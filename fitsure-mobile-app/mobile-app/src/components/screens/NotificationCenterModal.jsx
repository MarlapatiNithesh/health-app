import React, { useState, useEffect, useCallback } from 'react';
import { Bell, X, Zap, Droplets, Compass, Pill, Moon, CheckCircle2, RefreshCw, Sparkles, ShieldAlert, Check, Info, Volume2, VolumeX, Mic, Square } from 'lucide-react';
import { api, DATA_CHANGED_EVENT } from '../../services/api';
import { voiceAlertService, VOICE_LANGUAGES, VOICE_SETTINGS_EVENT } from '../../services/voiceAlertService';
import { GuardianOrderPortalModal } from './GuardianOrderPortalModal';

function cleanBrandText(text = '') {
  return String(text || '').replace(/MediBot\s*Care/gi, 'FitSure Care').replace(/MediBot/gi, 'FitSure');
}

function isGuardianNotif(n) {
  const st = String(n?.sourceType || '');
  const mt = String(n?.metadata?.type || '');
  return st.startsWith('guardian_') || mt.startsWith('guardian_');
}

function alertDedupeKey(n) {
  if (!n) return null;
  if (n.sourceType === 'care_task' && n.sourceRefId) {
    return `care_task:${n.sourceRefId}`;
  }
  if (isGuardianNotif(n)) {
    const m = n.metadata || {};
    const itemId = m.doseId || m.mealTaskId || m.medicineName || m.subject || m.triggerKey || (n.sourceType === 'guardian_sos_missed_dose' || n.sourceType === 'guardian_missed_meal' ? n.sourceRefId : null) || n.sourceType || n.id;
    return `guardian:${m.patientId || n.sourceRefId || ''}:${itemId}`;
  }
  return null;
}

export function isTodayOrActiveEmergency(n) {
  if (!n) return false;
  const isEmergency =
    n.priority === 'critical' ||
    n.category === 'emergency_protocol' ||
    n.category === 'safety_alert';
  const rawDate = n.scheduledAt || n.createdAt || n.created_at;
  if (!rawDate) return true;
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return true;
  const now = new Date();
  if (isEmergency && n.status !== 'read' && n.status !== 'dismissed') {
    return (now.getTime() - parsed.getTime()) <= 24 * 3600_000;
  }
  return (
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
}

export function NotificationCenterModal({ isOpen, isGuardianMode = false, onClose, onOpenSos, onNavigateScreen, onUnreadCountChange, onVoiceTrigger }) {
  const [activeTab, setActiveTab] = useState('all'); // 'all', 'stream1', 'stream2', 'stream3', 'stream4'
  const [notifications, setNotifications] = useState([]);
  const [dueDoses, setDueDoses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [syncingLive, setSyncingLive] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState(null);
  const [voiceSettings, setVoiceSettings] = useState(() => voiceAlertService.getSettings());

  // Voice Assistant Preferences & State
  const [voiceEnabled, setVoiceEnabled] = useState(() => voiceAlertService.isVoiceEnabled());
  const [voiceLang, setVoiceLang] = useState(() => voiceAlertService.getLanguage());
  const [speakingId, setSpeakingId] = useState(null);
  const [listeningVoice, setListeningVoice] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');

  // Special Interactive Modals
  const [vagalModalOpen, setVagalModalOpen] = useState(false);
  const [vagalStep, setVagalStep] = useState('inhale');
  const [vagalSeconds, setVagalSeconds] = useState(4);
  const [vagalCycle, setVagalCycle] = useState(1);
  const [vagalTimerRunning, setVagalTimerRunning] = useState(false);

  const [carbsModalOpen, setCarbsModalOpen] = useState(false);
  const [retestSecondsRemaining, setRetestSecondsRemaining] = useState(15 * 60);
  const [retestTimerActive, setRetestTimerActive] = useState(false);

  const [daySummaryModalOpen, setDaySummaryModalOpen] = useState(false);
  const [guardianPortalData, setGuardianPortalData] = useState(null);

  const showToast = (msg) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 3500);
  };

  useEffect(() => {
    const sync = (e) => {
      const next = e?.detail || voiceAlertService.getSettings();
      setVoiceSettings(next);
      setVoiceEnabled(Boolean(next.enabled));
      if (next.language) setVoiceLang(next.language);
    };
    window.addEventListener(VOICE_SETTINGS_EVENT, sync);
    window.addEventListener('fitsure:voice-settings', sync);
    return () => {
      window.removeEventListener(VOICE_SETTINGS_EVENT, sync);
      window.removeEventListener('fitsure:voice-settings', sync);
    };
  }, []);

  const loadNotifications = useCallback(async () => {
    const cacheKey = `fitsure_notifs_cache_${isGuardianMode ? 'guardian' : 'patient'}`;
    let hadCached = false;
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
      if (cached && Array.isArray(cached.items)) {
        setNotifications(cached.items);
        setDueDoses(Array.isArray(cached.pending) ? cached.pending : []);
        hadCached = true;
      }
    } catch {}

    try {
      if (!hadCached) setLoading(true);
      const [notifsRes, careRes] = await Promise.all([
        api.getNotifications({ limit: 80 }).catch(() => ({ notifications: [] })),
        isGuardianMode ? Promise.resolve(null) : api.getCarePlan().catch(() => null),
      ]);
      const baseRaw = (notifsRes?.notifications || []).filter(
        (n) => n.status !== 'suppressed' && n.status !== 'failed' && isTodayOrActiveEmergency(n)
      );
      // Strictly isolate Patient alerts from Guardian-only alerts so Guardian alerts go only to Guardian view
      const rawItems = isGuardianMode
        ? baseRaw.filter(isGuardianNotif)
        : baseRaw.filter((n) => !isGuardianNotif(n));

      // Collapse repeated notifications for the exact same medicine dose, meal task, or patient alert -> 1 notification per item
      const seenKeys = new Set();
      const seenActiveCareIds = new Set();
      const items = [];
      for (const n of rawItems) {
        const key = alertDedupeKey(n);
        if (key) {
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
        }
        if (n.status !== 'read' && n.status !== 'dismissed' && n.sourceType === 'care_task' && n.sourceRefId) {
          seenActiveCareIds.add(n.sourceRefId);
        }
        items.push(n);
      }
      const pending = isGuardianMode
        ? []
        : (careRes?.medication?.items || []).filter((d) => d.status === 'due' || d.status === 'overdue' || d.status === 'snoozed');
      setNotifications(items);
      setDueDoses(pending);
      try { sessionStorage.setItem(cacheKey, JSON.stringify({ items, pending })); } catch {}
      const unread = items.filter((n) => n.status !== 'read' && n.status !== 'dismissed').length;
      const uncoveredPending = pending.filter((d) => !seenActiveCareIds.has(d.id)).length;
      onUnreadCountChange?.(unread + uncoveredPending);
    } catch (err) {
      console.warn('Failed to fetch notifications:', err);
    } finally {
      setLoading(false);
    }
  }, [isGuardianMode, onUnreadCountChange]);

  useEffect(() => {
    if (!isOpen) {
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      setListeningVoice(false);
      setSpeakingId(null);
      return;
    }
    loadNotifications();
    const s = voiceAlertService.getSettings();
    setVoiceSettings(s);
    setVoiceEnabled(Boolean(s.enabled));
    setVoiceLang(s.language || 'en');
    const refresh = () => loadNotifications();
    window.addEventListener('fitsure:notifications-updated', refresh);
    window.addEventListener('fitsure:notifications-changed', refresh);
    window.addEventListener('fitsure:care-updated', refresh);
    window.addEventListener(DATA_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('fitsure:notifications-updated', refresh);
      window.removeEventListener('fitsure:notifications-changed', refresh);
      window.removeEventListener('fitsure:care-updated', refresh);
      window.removeEventListener(DATA_CHANGED_EVENT, refresh);
    };
  }, [isOpen, loadNotifications]);

  // Vagal breathing cycle timer
  useEffect(() => {
    let interval = null;
    if (vagalModalOpen && vagalTimerRunning) {
      interval = setInterval(() => {
        setVagalSeconds((sec) => {
          if (sec > 1) return sec - 1;
          setVagalStep((currentStep) => {
            if (currentStep === 'inhale') return 'hold';
            if (currentStep === 'hold') return 'exhale';
            setVagalCycle((c) => (c < 4 ? c + 1 : 1));
            return 'inhale';
          });
          return 1;
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [vagalModalOpen, vagalTimerRunning]);

  useEffect(() => {
    if (vagalStep === 'inhale') setVagalSeconds(4);
    if (vagalStep === 'hold') setVagalSeconds(2);
    if (vagalStep === 'exhale') setVagalSeconds(6);
  }, [vagalStep]);

  useEffect(() => {
    let interval = null;
    if (retestTimerActive && retestSecondsRemaining > 0) {
      interval = setInterval(() => setRetestSecondsRemaining((s) => s - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [retestTimerActive, retestSecondsRemaining]);

  const handleToggleVoice = () => {
    const next = voiceAlertService.setVoiceEnabled(!voiceEnabled);
    setVoiceEnabled(next);
    showToast(next ? 'AI Voice notifications enabled' : 'AI Voice notifications muted');
  };

  const handleChangeLang = (code) => {
    const clean = voiceAlertService.setLanguage(code);
    setVoiceLang(clean);
    const meta = voiceAlertService.getLanguageMeta(clean);
    showToast(`Voice language set to ${meta.label}`);
    if (dueDoses.length > 0) {
      const sample = voiceAlertService.formatMedicinePrompt(dueDoses[0].title, dueDoses[0].instructions || '', clean);
      voiceAlertService.speak(sample, { languageCode: clean });
    }
  };

  const speakSingleItem = (id, spokenText) => {
    if (speakingId === id) {
      voiceAlertService.stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    voiceAlertService.playChime('medicine');
    voiceAlertService.speak(spokenText, {
      languageCode: voiceLang,
      onEnd: () => setSpeakingId((cur) => (cur === id ? null : cur)),
    });
  };

  const readAllAloud = () => {
    if (speakingId === '__all__') {
      voiceAlertService.stopSpeaking();
      setSpeakingId(null);
      return;
    }
    const parts = [];
    for (const d of dueDoses.slice(0, 3)) {
      const medName = d.name || d.title || 'Medicine';
      const medNote = d.note || d.instructions || d.time || '';
      parts.push(voiceAlertService.formatMedicinePrompt(medName, medNote, voiceLang));
    }
    for (const n of filteredNotifications.slice(0, 3)) {
      parts.push(voiceAlertService.formatNotificationSpeech(n, voiceLang));
    }
    const tpl = voiceAlertService.getTemplate(voiceLang);
    const fullSpeech = parts.length > 0 ? parts.join(' ') : tpl.allCaughtUp();
    setSpeakingId('__all__');
    voiceAlertService.playChime(dueDoses.length > 0 ? 'medicine' : 'meal');
    voiceAlertService.speak(fullSpeech, {
      languageCode: voiceLang,
      onEnd: () => setSpeakingId(null),
    });
  };

  const handleTakeDose = async (dose) => {
    const medName = dose.name || dose.title || 'Medicine';
    try {
      await api.takeCareDose(dose.id);
      const tpl = voiceAlertService.getTemplate(voiceLang);
      showToast(`Marked ${medName} as taken`);
      if (voiceEnabled) voiceAlertService.speak(tpl.takenConfirm(medName), { languageCode: voiceLang });
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await loadNotifications();
    } catch (err) {
      showToast(err?.message || 'Could not mark dose');
    }
  };

  const handleSnoozeDose = async (dose) => {
    const medName = dose.name || dose.title || 'Medicine';
    try {
      await api.snoozeCareDose(dose.id, 15);
      const tpl = voiceAlertService.getTemplate(voiceLang);
      showToast(`Snoozed ${medName} for 15 min`);
      if (voiceEnabled) voiceAlertService.speak(tpl.snoozeConfirm(), { languageCode: voiceLang });
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await loadNotifications();
    } catch (err) {
      showToast(err?.message || 'Could not snooze dose');
    }
  };

  const startAssistantMic = () => {
    if (listeningVoice) {
      voiceAlertService.stopListening();
      setListeningVoice(false);
      return;
    }
    if (!voiceAlertService.isSpeechRecognitionSupported()) {
      showToast('Microphone command is not available here — reading reminders aloud instead.');
      readAllAloud();
      return;
    }
    setVoiceTranscript('');
    setListeningVoice(true);
    voiceAlertService.startListening({
      languageCode: voiceLang,
      timeoutSeconds: 8,
      onTranscript: (text) => setVoiceTranscript(text),
      onCommand: async (cmd) => {
        setListeningVoice(false);
        if (cmd === 'TAKE' && dueDoses[0]) {
          await handleTakeDose(dueDoses[0]);
        } else if (cmd === 'SNOOZE' && dueDoses[0]) {
          await handleSnoozeDose(dueDoses[0]);
        } else if (cmd === 'SOS') {
          const tpl = voiceAlertService.getTemplate(voiceLang);
          voiceAlertService.speak(tpl.sosConfirm(), { languageCode: voiceLang });
          onClose?.();
          onOpenSos?.();
        } else if (cmd === 'READ') {
          readAllAloud();
        } else {
          readAllAloud();
        }
      },
      onTimeout: () => setListeningVoice(false),
      onError: () => {
        setListeningVoice(false);
        showToast('Could not hear microphone clearly. Tap Speak on any reminder.');
      },
    });
  };

  const handleAction = async (notif, actionLabel) => {
    const label = actionLabel || notif.actionLabel;
    try {
      if (label === 'START 2-MIN RESET') {
        setVagalModalOpen(true);
        setVagalTimerRunning(true);
        setVagalCycle(1);
        setVagalStep('inhale');
        setVagalSeconds(4);
      } else if (label === 'LOG FAST CARBS & RETEST') {
        setCarbsModalOpen(true);
        setRetestSecondsRemaining(15 * 60);
        setRetestTimerActive(true);
      } else if (label === 'VIEW DAY SUMMARY') {
        setDaySummaryModalOpen(true);
      } else if (notif.metadata?.type === 'guardian_refill' || label === 'Order Refill') {
        const res = notif.metadata?.refillToken
          ? await api.getGuardianRefillByToken(notif.metadata.refillToken)
          : await api.startGuardianOrderForPatient(notif.metadata?.patientId || notif.sourceRefId, { urgency: 'critical' });
        await api.recordNotificationEngagement(notif.id, 'read').catch(() => {});
        setGuardianPortalData({ token: res.token, initialData: res });
        return;
      } else if (isGuardianNotif(notif)) {
        await api.recordNotificationEngagement(notif.id, 'read').catch(() => {});
        onVoiceTrigger?.(notif);
        onClose?.();
        return;
      }

      // If this notification corresponds to a medication or meal care task:
      if (notif.sourceType === 'care_task' && notif.sourceRefId) {
        const lowerLabel = String(label || '').toLowerCase();
        const isMeal = notif.metadata?.taskKind === 'meal' || notif.category === 'nutrition_reminder';
        if (lowerLabel === 'skip') {
          if (isMeal) await api.skipCareMeal(notif.sourceRefId);
          else await api.skipCareDose(notif.sourceRefId);
          if (notif.id && !String(notif.id).startsWith('dose_')) {
            await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
          }
          setNotifications((prev) => prev.filter((n) => n.id !== notif.id && n.sourceRefId !== notif.sourceRefId));
          window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
          window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
          window.dispatchEvent(new Event('fitsure:care-updated'));
          showToast(isMeal ? 'Meal skipped for today' : 'Dose skipped');
          await loadNotifications();
          return;
        }
        if (/later|snooze/i.test(lowerLabel)) {
          if (isMeal) await api.snoozeCareMeal(notif.sourceRefId, 15);
          else await api.snoozeCareDose(notif.sourceRefId, 15);
          setNotifications((prev) => prev.filter((n) => n.id !== notif.id && n.sourceRefId !== notif.sourceRefId));
          window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
          window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
          window.dispatchEvent(new Event('fitsure:care-updated'));
          showToast('We will remind you again in 15 minutes');
          await loadNotifications();
          return;
        }
        if (/take|taken|mark|done|ले लिया|खा लिया/i.test(lowerLabel)) {
          if (isMeal) await api.completeCareMeal(notif.sourceRefId);
          else await api.takeCareDose(notif.sourceRefId);
          await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
          setNotifications((prev) => prev.filter((n) => n.id !== notif.id && n.sourceRefId !== notif.sourceRefId));
          window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
          window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
          window.dispatchEvent(new Event('fitsure:care-updated'));
          showToast(isMeal ? '✓ Meal logged & reminder cleared!' : '✓ Medicine marked as taken!');
          await loadNotifications();
          return;
        }
      }

      const medName = String(notif.metadata?.medication || '').toLowerCase();
      if (medName && /TAKEN/i.test(label)) {
        const matchingDose = dueDoses.find((d) => String(d.name || d.title || '').toLowerCase().includes(medName));
        if (matchingDose) {
          await api.takeCareDose(matchingDose.id).catch(() => {});
          window.dispatchEvent(new Event('fitsure:care-updated'));
        }
      }

      const res = await api.executeNotificationAction(notif.id, label);
      setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      if (res?.telemetryUpdate) {
        window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
      }
      showToast(cleanBrandText(res?.feedbackToast || `✓ Action "${label}" logged`));

      const navMap = {
        'View Nutrition': 'nutrition_dashboard',
        'View Diet Plan': 'nutrition_dashboard',
        'View Meals': 'nutrition_dashboard',
        'Log Meal': 'food_ocr_scanner',
        'Log Water': 'hydration_pacing',
        'View Hydration': 'hydration_pacing',
        'Track Steps': 'today',
        'Start a Walk': 'today',
        'View Step Progress': 'today',
        'View Vitals': 'vitals',
        'Check Glucose': 'vitals',
        'View Blood Pressure': 'vitals',
        'View Details': 'vitals',
        'Check Supply': 'care',
        'Review Course': 'care',
      };
      if (label === 'Call Emergency Services') {
        onClose?.();
        onOpenSos?.();
        return;
      }
      if (navMap[label] && typeof onNavigateScreen === 'function') {
        onClose?.();
        onNavigateScreen(navMap[label]);
        return;
      }

      await loadNotifications();
    } catch (err) {
      console.error('Action failed:', err);
      showToast(`Action completed: ${label}`);
    }
  };

  const handleSyncLive = async () => {
    try {
      setSyncingLive(true);
      await api.syncLiveNotifications().catch(() => null);
      await loadNotifications();
      showToast('Notifications refreshed with your latest vitals & medicines.');
    } catch (err) {
      console.warn('Sync live failed:', err);
      await loadNotifications();
    } finally {
      setSyncingLive(false);
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await api.recordNotificationEngagement(id, 'read');
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === id ? { ...n, status: 'read' } : n));
        onUnreadCountChange?.(next.filter((n) => n.status !== 'read' && n.status !== 'dismissed').length + dueDoses.length);
        return next;
      });
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    } catch (err) {
      console.warn('Mark read failed:', err);
    }
  };

  const handleDismiss = async (id) => {
    try {
      await api.recordNotificationEngagement(id, 'dismissed');
      setNotifications((prev) => {
        const next = prev.filter((n) => n.id !== id);
        onUnreadCountChange?.(next.filter((n) => n.status !== 'read' && n.status !== 'dismissed').length + dueDoses.length);
        return next;
      });
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    } catch (err) {
      console.warn('Dismiss failed:', err);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => (
        n.status !== 'dismissed' ? { ...n, status: 'read' } : n
      )));
      onUnreadCountChange?.(dueDoses.length);
      window.dispatchEvent(new Event('fitsure:notifications-changed'));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      showToast('All notifications marked as read.');
    } catch (err) {
      console.warn('Mark all read failed:', err);
    }
  };

  const toggleLanguage = (lang) => {
    const next = voiceAlertService.saveSettings({ language: lang });
    setVoiceSettings(next);
    setVoiceLang(next.language || 'en');
    showToast(lang === 'hi' ? 'आवाज़ की भाषा: हिंदी चुनी गई' : 'Voice language set to English');
  };

  if (!isOpen) return null;

  const filteredNotifications = notifications.filter((n) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'stream1') {
      return n.priority === 'critical' || n.category === 'emergency_protocol' || n.category === 'safety_alert' || n.metadata?.stream === 'stream1_emergency' || n.metadata?.tier === 1;
    }
    if (activeTab === 'stream2') {
      return n.category === 'circadian_goal' || n.category === 'goal_achievement' || n.category === 'hydration_reminder' || n.metadata?.stream === 'stream2_circadian' || n.metadata?.tier === 2;
    }
    if (activeTab === 'stream3') {
      return n.category === 'chrono_regimen' || n.category === 'medication_reminder' || n.metadata?.stream === 'stream3_chrono_regimen' || n.metadata?.tier === 3;
    }
    if (activeTab === 'stream4') {
      return n.category === 'sleep_guard' || n.metadata?.stream === 'stream4_sleep_guard' || n.metadata?.stepDebtSuppressed || n.metadata?.tier === 4;
    }
    return true;
  });

  const activeNotifDoseIds = new Set(
    notifications
      .filter((n) => n.status !== 'read' && n.status !== 'dismissed' && n.sourceRefId && (n.category === 'medication_reminder' || n.category === 'chrono_regimen'))
      .map((n) => n.sourceRefId)
  );
  const unreadCount = notifications.filter((n) => n.status !== 'read' && n.status !== 'dismissed').length
    + dueDoses.filter((d) => !activeNotifDoseIds.has(d.id)).length;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in select-none">
      <div className="w-full max-w-[460px] h-[94vh] sm:h-[90vh] bg-[#F8FAF8] border border-neutral-200 rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl relative text-neutral-900">
        {feedbackToast && (
          <div className="absolute top-3 left-4 right-4 z-50 bg-neutral-900 text-white px-4 py-2.5 rounded-2xl font-bold text-xs shadow-xl flex items-center gap-2">
            <Sparkles size={15} className="text-[#97E432] shrink-0" />
            <span className="flex-1 truncate">{feedbackToast}</span>
          </div>
        )}

        {/* Header matching FitSure Light Theme */}
        <div className="px-4 pt-4 pb-3 border-b border-neutral-100 bg-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#97E432] flex items-center justify-center text-neutral-950 shadow-xs shrink-0">
              <Bell size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-black text-neutral-900 tracking-tight truncate">
                  Notifications
                </h2>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 text-[10px] font-black bg-[#97E432] text-neutral-950 rounded-full shrink-0">
                    {unreadCount} active
                  </span>
                )}
              </div>
              <p className="text-[10px] text-neutral-500 font-medium truncate">
                Today &amp; Urgent · Meds, Meals &amp; Voice
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="px-2 py-1.5 rounded-xl text-[11px] font-bold bg-lime-50 hover:bg-lime-100 text-neutral-800 border border-lime-200 cursor-pointer"
                title="Mark all read"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={handleSyncLive}
              disabled={syncingLive}
              className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition flex items-center gap-1 bg-limeSoft hover:bg-lime-100 text-emerald-900 border border-limeBright/40 cursor-pointer"
              title="Sync live telemetry and prescriptions"
            >
              <RefreshCw size={12} className={syncingLive ? 'animate-spin' : ''} />
              <span>{syncingLive ? 'Syncing…' : 'Sync'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="w-8 h-8 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-600 hover:text-neutral-900 flex items-center justify-center transition cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* AI Voice & Bilingual Control Bar */}
        <div className="px-4 py-2.5 bg-white border-b border-neutral-100 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={handleToggleVoice}
                className={`px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 border cursor-pointer transition ${
                  voiceEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-neutral-100 text-neutral-500 border-neutral-200'
                }`}
              >
                {voiceEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{voiceEnabled ? 'Voice ON' : 'Muted'}</span>
              </button>

              <div className="flex items-center bg-neutral-100 rounded-full p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => toggleLanguage('en')}
                  className={`px-2 py-0.5 rounded-full cursor-pointer transition ${
                    voiceLang === 'en' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-500'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => toggleLanguage('hi')}
                  className={`px-2 py-0.5 rounded-full cursor-pointer transition ${
                    voiceLang === 'hi' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-500'
                  }`}
                >
                  हिंदी
                </button>
              </div>

              <select
                aria-label="Voice language"
                value={voiceLang}
                onChange={(e) => handleChangeLang(e.target.value)}
                className="px-1.5 py-1 rounded-xl bg-neutral-50 border border-neutral-200 text-[10px] font-bold text-neutral-800 cursor-pointer"
              >
                {VOICE_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeLabel}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={readAllAloud}
                className="px-2.5 py-1 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-[11px] flex items-center gap-1 cursor-pointer shadow-xs"
              >
                {speakingId === '__all__' ? <Square size={11} /> : <Volume2 size={12} />}
                <span>{speakingId === '__all__' ? 'Stop' : 'Read'}</span>
              </button>
              <button
                type="button"
                onClick={startAssistantMic}
                className={`px-2.5 py-1 rounded-xl font-bold text-[11px] flex items-center gap-1 cursor-pointer transition ${
                  listeningVoice
                    ? 'bg-red-600 text-white animate-pulse'
                    : 'bg-neutral-900 text-white'
                }`}
              >
                <Mic size={12} />
                <span>{listeningVoice ? 'Listening…' : 'Ask'}</span>
              </button>
            </div>
          </div>
          {(listeningVoice || voiceTranscript) && (
            <p className="text-[10px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 font-semibold">
              {listeningVoice ? 'Say "Taken", "Not taken", "Snooze", "Read", or "Help / SOS"…' : `Heard: "${voiceTranscript}"`}
            </p>
          )}
        </div>

        {/* Category Filter Tabs */}
        <div className="px-3 py-2 bg-white/80 border-b border-neutral-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          {[
            { id: 'all', label: `All (${notifications.length + dueDoses.length})` },
            { id: 'stream3', label: 'Medicines' },
            { id: 'stream1', label: 'Urgent' },
            { id: 'stream2', label: 'Daily Care' },
            { id: 'stream4', label: 'Sleep' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-neutral-900 text-white shadow-xs'
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Notifications Feed */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 no-scrollbar">
          {/* Live Due Care Plan Doses */}
          {(activeTab === 'all' || activeTab === 'stream3') && dueDoses.map((dose) => {
            const doseName = dose.name || dose.title || 'Medicine';
            const doseNote = dose.note || dose.instructions || '';
            const spoken = voiceAlertService.formatMedicinePrompt(doseName, doseNote, voiceLang);
            const isSpeakingThis = speakingId === `dose_${dose.id}`;
            return (
              <div key={`dose_${dose.id}`} className="bg-white rounded-2xl border border-emerald-200 p-3.5 shadow-soft space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                    Medicine Due
                  </span>
                  <button
                    type="button"
                    onClick={() => speakSingleItem(`dose_${dose.id}`, spoken)}
                    className="px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Volume2 size={11} />
                    <span>{isSpeakingThis ? 'Stop' : 'Speak'}</span>
                  </button>
                </div>
                <div>
                  <h3 className="text-xs font-black text-neutral-900">{doseName} is due</h3>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    {doseNote || `Scheduled ${dose.time || dose.timeLabel || 'now'} · FitSure voice ready`}
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleTakeDose(dose)}
                    className="flex-1 py-2 rounded-xl bg-[#97E432] text-neutral-950 font-extrabold text-xs cursor-pointer"
                  >
                    Mark as Taken
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSnoozeDose(dose)}
                    className="px-3 py-2 rounded-xl bg-neutral-100 text-neutral-700 font-bold text-xs cursor-pointer"
                  >
                    Remind Me Later
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAction({ sourceType: 'care_task', sourceRefId: dose.id, id: `dose_${dose.id}`, category: 'medication_reminder' }, 'Skip')}
                    className="px-2.5 py-2 rounded-xl bg-white border border-neutral-200 text-neutral-600 font-bold text-xs cursor-pointer"
                  >
                    Skip
                  </button>
                </div>
              </div>
            );
          })}

          {loading && notifications.length === 0 && dueDoses.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-neutral-500 gap-2">
              <div className="w-7 h-7 border-2 border-[#97E432] border-t-neutral-900 rounded-full animate-spin" />
              <p className="text-xs font-semibold">Loading your alerts…</p>
            </div>
          ) : filteredNotifications.length === 0 && ((activeTab !== 'all' && activeTab !== 'stream3') || dueDoses.length === 0) ? (
            <div className="py-14 flex flex-col items-center justify-center text-center px-4">
              <div className="w-12 h-12 rounded-2xl bg-white border border-neutral-200 flex items-center justify-center text-neutral-400 mb-3 shadow-xs">
                <Bell size={22} />
              </div>
              <h4 className="text-sm font-bold text-neutral-900">All Caught Up</h4>
              <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
                Medicine reminders, meal cues, and emergency alerts appear here automatically with voice guidance.
              </p>
            </div>
          ) : (
            filteredNotifications.map((notif) => {
              const isCritical = notif.priority === 'critical' || notif.category === 'emergency_protocol' || notif.category === 'safety_alert';
              const isChrono = notif.category === 'chrono_regimen' || notif.category === 'medication_reminder' || notif.metadata?.stream === 'stream3_chrono_regimen';
              const isSleepGuard = notif.category === 'sleep_guard' || notif.metadata?.stream === 'stream4_sleep_guard';
              const isCircadian = notif.category === 'circadian_goal' || notif.category === 'goal_achievement' || notif.category === 'hydration_reminder' || notif.category === 'nutrition_reminder' || notif.metadata?.stream === 'stream2_circadian';
              const isRead = notif.status === 'read';

              let cardTone = 'bg-white border-neutral-100';
              let streamBadge = 'Care Update';
              let badgeColor = 'bg-neutral-100 text-neutral-700 border-neutral-200';

              if (isCritical) {
                cardTone = 'bg-red-50/70 border-red-200';
                streamBadge = 'Urgent Alert';
                badgeColor = 'bg-red-100 text-red-800 border-red-200';
              } else if (isSleepGuard) {
                cardTone = 'bg-white border-slate-200';
                streamBadge = 'Sleep Guard';
                badgeColor = 'bg-slate-100 text-slate-700 border-slate-200';
              } else if (isChrono) {
                cardTone = isRead ? 'bg-white border-neutral-100' : 'bg-amber-50/70 border-amber-200';
                streamBadge = 'Medicine Reminder';
                badgeColor = 'bg-amber-100 text-amber-900 border-amber-200';
              } else if (isCircadian) {
                cardTone = 'bg-white border-neutral-100';
                streamBadge = 'Daily Goal';
                badgeColor = 'bg-limeSoft text-emerald-900 border-limeBright/40';
              }
              const spokenText = voiceAlertService.formatNotificationSpeech(notif, voiceLang);
              const isSpeakingThis = speakingId === notif.id;

              return (
                <div
                  key={notif.id}
                  className={`relative p-3.5 rounded-2xl border shadow-soft transition-all ${cardTone} ${
                    isRead ? 'opacity-75' : 'opacity-100'
                  }`}
                >
                  {/* Top Meta Line */}
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${badgeColor}`}>
                      {streamBadge}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => speakSingleItem(notif.id, spokenText)}
                        className="px-2 py-0.5 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Speak this alert"
                      >
                        <Volume2 size={11} />
                        <span>{isSpeakingThis ? 'Stop' : 'Speak'}</span>
                      </button>
                      <span className="text-[10px] text-neutral-400 font-medium">
                        {notif.createdAt || notif.created_at
                          ? new Date(notif.createdAt || notif.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'Just now'}
                      </span>
                    </div>
                  </div>

                  {/* Title & Body */}
                  <h3 className="text-xs font-black text-neutral-900 tracking-tight">
                    {cleanBrandText(notif.title)}
                  </h3>
                  <p className="text-[11px] text-neutral-600 mt-1 leading-relaxed font-medium">
                    {cleanBrandText(notif.body)}
                  </p>

                  {notif.metadata?.protocol && (
                    <div className="mt-2 p-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-[11px] text-neutral-700 flex items-start gap-1.5">
                      <Info size={14} className="text-emerald-700 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-neutral-900">Care Protocol: </span>
                        <span>{notif.metadata.protocol}</span>
                      </div>
                    </div>
                  )}

                  {notif.metadata?.instructions && (
                    <div className="mt-2 p-2 rounded-xl bg-limeSoft/70 border border-limeBright/30 text-[11px] text-emerald-950 flex items-start gap-1.5">
                      <Pill size={13} className="text-emerald-800 shrink-0 mt-0.5" />
                      <span>{notif.metadata.instructions}</span>
                    </div>
                  )}

                  {/* Course-ending tomorrow interactive continuation options */}
                  {notif.metadata?.phase === 'course_ending_tomorrow' && Array.isArray(notif.metadata?.options) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {notif.metadata.options.map((opt) => (
                        <button
                          key={opt.key || opt.label}
                          type="button"
                          onClick={() => handleAction(notif, opt.label)}
                          className="px-2.5 py-1 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 font-bold text-[10px] cursor-pointer"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="mt-2.5 pt-2 border-t border-neutral-100 flex items-center justify-between gap-2">
                    {(notif.actionLabel || notif.action_label) ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleAction(notif, notif.actionLabel || notif.action_label)}
                          className={`flex-1 py-1.5 px-3 rounded-xl font-bold text-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs ${
                            isCritical
                              ? 'bg-red-600 hover:bg-red-700 text-white'
                              : 'bg-[#97E432] hover:bg-limeAccent text-neutral-950 shadow-glow-lime'
                          }`}
                        >
                          {isCritical ? <Zap size={13} /> : isChrono ? <Pill size={13} /> : <CheckCircle2 size={13} />}
                          <span>{notif.actionLabel || notif.action_label}</span>
                        </button>
                        {notif.sourceType === 'care_task' && notif.metadata?.taskKind === 'medication' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleAction(notif, 'Remind Me Later')}
                              className="px-2 py-1.5 rounded-xl bg-neutral-100 text-neutral-700 font-bold text-[10px] cursor-pointer"
                            >
                              Later
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAction(notif, 'Skip')}
                              className="px-2 py-1.5 rounded-xl bg-white border border-neutral-200 text-neutral-600 font-bold text-[10px] cursor-pointer"
                            >
                              Skip
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <span className="text-[10px] text-neutral-400">FitSure health update</span>
                    )}

                    <div className="flex items-center gap-1 shrink-0">
                      {typeof onVoiceTrigger === 'function' && (isChrono || isCritical || notif.category === 'nutrition_reminder') && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose?.();
                            onVoiceTrigger(notif);
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                          title="Speak & reply by voice"
                        >
                          <Volume2 size={13} />
                          <span>Voice</span>
                        </button>
                      )}
                      {!isRead && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(notif.id)}
                          className="p-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-600 transition cursor-pointer"
                          title="Mark as Read"
                        >
                          <Check size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDismiss(notif.id)}
                        className="p-1.5 rounded-xl bg-neutral-100 hover:bg-red-50 text-neutral-500 hover:text-red-600 transition cursor-pointer"
                        title="Dismiss"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-white border-t border-neutral-100 text-[10px] text-neutral-500 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#97E432]" />
            <span className="font-semibold text-neutral-700">Live Push + Voice Active</span>
          </div>
          <span>{voiceEnabled ? `Voice: ${voiceAlertService.getLanguageMeta(voiceLang).nativeLabel}` : 'Voice muted'}</span>
        </div>
      </div>

      {/* Light-themed Clinical Sub-Modals */}
      {vagalModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="max-w-xs w-full bg-white border border-neutral-200 rounded-3xl p-6 text-center text-neutral-900 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setVagalModalOpen(false)}
              className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-800 cursor-pointer"
            >
              ✕
            </button>

            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900 bg-limeSoft px-3 py-1 rounded-full border border-limeBright/40">
              Vagal Reset Protocol
            </span>

            <h3 className="text-base font-black text-neutral-900 mt-3">
              Diaphragmatic Pacer (4-2-6)
            </h3>
            <p className="text-xs text-neutral-500 mt-1">
              Cycle {vagalCycle} of 4 · Sit upright and relax shoulders.
            </p>

            <div className="my-6 flex items-center justify-center">
              <div
                className={`w-36 h-36 rounded-full flex flex-col items-center justify-center border-4 transition-all duration-1000 ${
                  vagalStep === 'inhale'
                    ? 'border-[#97E432] bg-limeSoft scale-110 shadow-md'
                    : vagalStep === 'hold'
                    ? 'border-amber-400 bg-amber-50 scale-105'
                    : 'border-emerald-500 bg-emerald-50 scale-95'
                }`}
              >
                <span className="text-xs font-black uppercase tracking-wider text-neutral-700">
                  {vagalStep === 'inhale' ? 'Inhale (4s)' : vagalStep === 'hold' ? 'Hold (2s)' : 'Exhale (6s)'}
                </span>
                <span className="text-3xl font-black text-neutral-900 mt-1">
                  {vagalSeconds}s
                </span>
              </div>
            </div>

            <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-2xl text-xs text-neutral-700 flex items-center gap-2 text-left mb-4">
              <Droplets size={16} className="text-emerald-700 shrink-0" />
              <span>Sip 200ml cool water slowly to steady your pulse.</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setVagalModalOpen(false);
                showToast('2-Minute Reset complete');
              }}
              className="w-full py-2.5 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black rounded-xl text-xs shadow-glow-lime transition active:scale-95 cursor-pointer"
            >
              Complete Reset
            </button>
          </div>
        </div>
      )}

      {carbsModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="max-w-xs w-full bg-white border border-red-200 rounded-3xl p-6 text-center text-neutral-900 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setCarbsModalOpen(false)}
              className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-800 cursor-pointer"
            >
              ✕
            </button>

            <span className="text-[10px] font-black uppercase tracking-wider text-red-800 bg-red-100 px-3 py-1 rounded-full border border-red-200">
              Rule of 15 Activated
            </span>

            <h3 className="text-base font-black text-neutral-900 mt-3">
              Fast Carbohydrates Logged
            </h3>
            <p className="text-xs text-neutral-600 mt-1">
              Take 15–20g fast carbs (half cup juice / 1 tbsp honey / glucose tablets).
            </p>

            <div className="my-5 p-4 rounded-2xl bg-red-50 border border-red-200 text-center">
              <span className="text-[10px] font-bold text-red-700 uppercase tracking-wider block">
                Re-Test Alarm In
              </span>
              <span className="text-3xl font-black text-neutral-900 tracking-widest font-mono mt-1 block">
                {Math.floor(retestSecondsRemaining / 60)}:
                {String(retestSecondsRemaining % 60).padStart(2, '0')}
              </span>
              <p className="text-[10px] text-neutral-500 mt-1">
                Sit comfortably and re-check blood sugar after 15 mins.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCarbsModalOpen(false);
                showToast('15-Minute re-test timer active');
              }}
              className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-black rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer"
            >
              Acknowledge &amp; Monitor
            </button>
          </div>
        </div>
      )}

      {daySummaryModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="max-w-xs w-full bg-white border border-neutral-200 rounded-3xl p-6 text-center text-neutral-900 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setDaySummaryModalOpen(false)}
              className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-800 cursor-pointer"
            >
              ✕
            </button>

            <div className="w-12 h-12 rounded-2xl bg-limeSoft text-emerald-900 flex items-center justify-center mx-auto mb-3 border border-limeBright/30">
              <Moon size={24} />
            </div>

            <h3 className="text-base font-black text-neutral-900">
              Rest &amp; Recharge Runway
            </h3>
            <p className="text-xs text-neutral-500 mt-1">
              Activity prompts silenced past 9:30 PM to protect deep sleep.
            </p>

            <div className="my-5 p-3.5 bg-neutral-50 rounded-2xl border border-neutral-200 text-left space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Walking Streak:</span>
                <span className="font-bold text-emerald-700">Protected ✓</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Night Fluid Guard:</span>
                <span className="font-bold text-neutral-800">Active</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Morning Runway:</span>
                <span className="font-bold text-neutral-800">07:15 AM</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDaySummaryModalOpen(false)}
              className="w-full py-2.5 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black rounded-xl text-xs shadow-glow-lime transition active:scale-95 cursor-pointer"
            >
              Goodnight
            </button>
          </div>
        </div>
      )}

      {guardianPortalData && (
        <GuardianOrderPortalModal
          token={guardianPortalData.token}
          initialData={guardianPortalData.initialData}
          onClose={() => setGuardianPortalData(null)}
          onOrderConfirmed={({ channel, eta }) => {
            showToast(`✓ Refill ordered via ${String(channel || '').toUpperCase()} · ETA ${eta}`);
            setGuardianPortalData(null);
            loadNotifications();
          }}
        />
      )}
    </div>
  );
}
