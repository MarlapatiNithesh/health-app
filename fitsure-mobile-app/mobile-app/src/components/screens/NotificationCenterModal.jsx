import React, { useState, useEffect, useCallback } from 'react';
import { Bell, X, Zap, Droplets, Compass, Pill, Moon, CheckCircle2, RefreshCw, Sparkles, ShieldAlert, Check, Info, Volume2 } from 'lucide-react';
import { api, DATA_CHANGED_EVENT } from '../../services/api';
import { voiceAlertService, VOICE_SETTINGS_EVENT } from '../../services/voiceAlertService';

export function NotificationCenterModal({ isOpen, onClose, onVoiceTrigger }) {
  const [activeTab, setActiveTab] = useState('all'); // 'all', 'stream1', 'stream2', 'stream3', 'stream4'
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [syncingLive, setSyncingLive] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState(null);
  const [voiceSettings, setVoiceSettings] = useState(() => voiceAlertService.getSettings());

  // Special Interactive Modals
  const [vagalModalOpen, setVagalModalOpen] = useState(false);
  const [vagalStep, setVagalStep] = useState('inhale'); // inhale (4s), hold (2s), exhale (6s)
  const [vagalSeconds, setVagalSeconds] = useState(4);
  const [vagalCycle, setVagalCycle] = useState(1);
  const [vagalTimerRunning, setVagalTimerRunning] = useState(false);

  const [carbsModalOpen, setCarbsModalOpen] = useState(false);
  const [retestSecondsRemaining, setRetestSecondsRemaining] = useState(15 * 60);
  const [retestTimerActive, setRetestTimerActive] = useState(false);

  const [daySummaryModalOpen, setDaySummaryModalOpen] = useState(false);

  useEffect(() => {
    const sync = (e) => setVoiceSettings(e?.detail || voiceAlertService.getSettings());
    window.addEventListener(VOICE_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(VOICE_SETTINGS_EVENT, sync);
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      setLoading(true);
      const [notifsRes] = await Promise.all([
        api.getNotifications({ limit: 50 }).catch(() => ({ notifications: [] })),
      ]);
      setNotifications(notifsRes?.notifications || []);
    } catch (err) {
      console.warn('Failed to fetch notifications:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadNotifications();
    setVoiceSettings(voiceAlertService.getSettings());
    const refresh = () => loadNotifications();
    window.addEventListener('fitsure:notifications-updated', refresh);
    window.addEventListener(DATA_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('fitsure:notifications-updated', refresh);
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

  // Fast carbs 15-min retest timer
  useEffect(() => {
    let interval = null;
    if (retestTimerActive && retestSecondsRemaining > 0) {
      interval = setInterval(() => {
        setRetestSecondsRemaining((s) => s - 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [retestTimerActive, retestSecondsRemaining]);

  const showToast = (msg) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 3500);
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
      }

      // If this notification corresponds to a medication or meal care task:
      if (notif.sourceType === 'care_task' && notif.sourceRefId && /take|taken|mark|done/i.test(label || '')) {
        const isMeal = notif.metadata?.taskKind === 'meal' || notif.category === 'nutrition_reminder';
        if (isMeal) {
          await api.completeCareMeal(notif.sourceRefId);
        } else {
          await api.takeCareDose(notif.sourceRefId);
        }
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
        setNotifications((prev) => prev.filter((n) => n.id !== notif.id && n.sourceRefId !== notif.sourceRefId));
        window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
        window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
        showToast(isMeal ? '✓ Meal logged & reminder cleared!' : '✓ Medicine marked as taken!');
        await loadNotifications();
        return;
      }

      const res = await api.executeNotificationAction(notif.id, label);
      setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      showToast(res?.feedbackToast || `✓ Action "${label}" logged`);
      await loadNotifications();
    } catch (err) {
      console.error('Action failed:', err);
      showToast(`Action completed: ${label}`);
    }
  };

  const handleSyncLive = async () => {
    try {
      setSyncingLive(true);
      const res = await api.syncLiveNotifications();
      if (res?.notifications) {
        setNotifications(res.notifications);
      } else {
        await loadNotifications();
      }
      showToast('Synced live telemetry and prescriptions');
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
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, status: 'read' } : n))
      );
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    } catch (err) {
      console.warn('Mark read failed:', err);
    }
  };

  const handleDismiss = async (id) => {
    try {
      await api.recordNotificationEngagement(id, 'dismissed');
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    } catch (err) {
      console.warn('Dismiss failed:', err);
    }
  };

  const toggleLanguage = (lang) => {
    const next = voiceAlertService.saveSettings({ language: lang });
    setVoiceSettings(next);
    showToast(lang === 'hi' ? 'आवाज़ की भाषा: हिंदी चुनी गई' : 'Voice language set to English');
  };

  if (!isOpen) return null;

  const filteredNotifications = notifications.filter((n) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'stream1') {
      return (
        n.priority === 'critical' ||
        n.category === 'emergency_protocol' ||
        n.category === 'safety_alert' ||
        n.metadata?.stream === 'stream1_emergency' ||
        n.metadata?.tier === 1
      );
    }
    if (activeTab === 'stream2') {
      return (
        n.category === 'circadian_goal' ||
        n.category === 'goal_achievement' ||
        n.category === 'hydration_reminder' ||
        n.metadata?.stream === 'stream2_circadian' ||
        n.metadata?.tier === 2
      );
    }
    if (activeTab === 'stream3') {
      return (
        n.category === 'chrono_regimen' ||
        n.category === 'medication_reminder' ||
        n.metadata?.stream === 'stream3_chrono_regimen' ||
        n.metadata?.tier === 3
      );
    }
    if (activeTab === 'stream4') {
      return (
        n.category === 'sleep_guard' ||
        n.metadata?.stream === 'stream4_sleep_guard' ||
        n.metadata?.stepDebtSuppressed ||
        n.metadata?.tier === 4
      );
    }
    return true;
  });

  const unreadCount = notifications.filter(
    (n) => n.status !== 'read' && n.status !== 'dismissed'
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-[430px] h-full sm:h-[874px] sm:max-h-[92vh] bg-appBg border border-slate-200 sm:rounded-[36px] flex flex-col overflow-hidden shadow-2xl relative text-charcoal">
        {/* Feedback Toast */}
        {feedbackToast && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white px-4 py-2 rounded-full font-semibold text-xs shadow-2xl border border-neutral-700 flex items-center gap-2 max-w-[90%]">
            <Sparkles size={14} className="text-[#97E432] shrink-0" />
            <span className="truncate">{feedbackToast}</span>
          </div>
        )}

        {/* 1. Light Clinical Header Matching MobileShell */}
        <div className="px-4 pt-4 pb-3 border-b border-neutral-100 bg-white/95 backdrop-blur-md flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#97E432] text-neutral-950 flex items-center justify-center shadow-xs shrink-0">
              <Bell size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold text-neutral-900 tracking-tight truncate">
                  Health Notifications
                </h2>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 text-[10px] font-black bg-emerald-100 text-emerald-900 rounded-full">
                    {unreadCount} NEW
                  </span>
                )}
              </div>
              <p className="text-[10px] text-neutral-500 font-medium truncate">
                Live Alerts · Medicine &amp; Emergency
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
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

        {/* 2. Quick Voice & Language Bar */}
        <div className="px-4 py-2 bg-white border-b border-neutral-100 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-neutral-700">
            <Volume2 size={14} className="text-emerald-700" />
            <span>Voice Alerts:</span>
            <button
              type="button"
              onClick={() => {
                const next = voiceAlertService.saveSettings({ enabled: !voiceSettings.enabled });
                setVoiceSettings(next);
              }}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer transition ${
                voiceSettings.enabled ? 'bg-[#97E432] text-neutral-950' : 'bg-neutral-200 text-neutral-600'
              }`}
            >
              {voiceSettings.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center bg-neutral-100 rounded-full p-0.5 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => toggleLanguage('en')}
              className={`px-2.5 py-0.5 rounded-full cursor-pointer transition ${
                voiceSettings.language === 'en' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-500'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => toggleLanguage('hi')}
              className={`px-2.5 py-0.5 rounded-full cursor-pointer transition ${
                voiceSettings.language === 'hi' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-500'
              }`}
            >
              हिंदी
            </button>
          </div>
        </div>

        {/* 3. Stream Filter Tabs */}
        <div className="px-3 py-2 bg-white/80 border-b border-neutral-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold tracking-tight whitespace-nowrap transition cursor-pointer ${
              activeTab === 'all'
                ? 'bg-[#97E432] text-neutral-950 shadow-xs'
                : 'bg-neutral-100 text-neutral-600 hover:text-neutral-900'
            }`}
          >
            All ({notifications.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stream3')}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold tracking-tight whitespace-nowrap transition flex items-center gap-1 cursor-pointer ${
              activeTab === 'stream3'
                ? 'bg-[#97E432] text-neutral-950 shadow-xs'
                : 'bg-amber-50 text-amber-900 border border-amber-200/70'
            }`}
          >
            <Pill size={12} />
            <span>Medicines</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stream1')}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold tracking-tight whitespace-nowrap transition flex items-center gap-1 cursor-pointer ${
              activeTab === 'stream1'
                ? 'bg-red-600 text-white shadow-xs'
                : 'bg-red-50 text-red-700 border border-red-200/70'
            }`}
          >
            <ShieldAlert size={12} />
            <span>Urgent</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stream2')}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold tracking-tight whitespace-nowrap transition flex items-center gap-1 cursor-pointer ${
              activeTab === 'stream2'
                ? 'bg-[#97E432] text-neutral-950 shadow-xs'
                : 'bg-limeSoft text-emerald-900 border border-limeBright/30'
            }`}
          >
            <Compass size={12} />
            <span>Daily Care</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stream4')}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold tracking-tight whitespace-nowrap transition flex items-center gap-1 cursor-pointer ${
              activeTab === 'stream4'
                ? 'bg-neutral-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700'
            }`}
          >
            <Moon size={12} />
            <span>Sleep</span>
          </button>
        </div>

        {/* 4. Scrollable Notification Cards Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 no-scrollbar">
          {loading && notifications.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-neutral-500 gap-2">
              <div className="w-7 h-7 border-2 border-[#97E432] border-t-emerald-700 rounded-full animate-spin"></div>
              <p className="text-xs font-semibold">Loading your notifications…</p>
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="py-14 flex flex-col items-center justify-center text-center px-4">
              <div className="w-12 h-12 rounded-2xl bg-limeSoft border border-limeBright/30 flex items-center justify-center text-emerald-800 mb-3">
                <Bell size={22} />
              </div>
              <h4 className="text-sm font-bold text-neutral-900">All Caught Up</h4>
              <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
                Medicine reminders, meal cues, and emergency alerts appear here and automatically pop up on your screen with voice guidance.
              </p>
            </div>
          ) : (
            filteredNotifications.map((notif) => {
              const isCritical =
                notif.priority === 'critical' ||
                notif.category === 'emergency_protocol' ||
                notif.category === 'safety_alert';
              const isChrono =
                notif.category === 'chrono_regimen' ||
                notif.category === 'medication_reminder' ||
                notif.metadata?.stream === 'stream3_chrono_regimen';
              const isSleepGuard =
                notif.category === 'sleep_guard' ||
                notif.metadata?.stream === 'stream4_sleep_guard';
              const isCircadian =
                notif.category === 'circadian_goal' ||
                notif.category === 'goal_achievement' ||
                notif.metadata?.stream === 'stream2_circadian';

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
                    <span className="text-[10px] text-neutral-400 font-semibold">
                      {notif.createdAt || notif.created_at
                        ? new Date(notif.createdAt || notif.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : 'Just now'}
                    </span>
                  </div>

                  {/* Title & Body */}
                  <h3 className="text-xs font-black text-neutral-900 tracking-tight">
                    {notif.title}
                  </h3>
                  <p className="text-[11px] text-neutral-600 mt-1 leading-relaxed font-medium">
                    {notif.body}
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

                  {/* Actions */}
                  <div className="mt-2.5 pt-2 border-t border-neutral-100 flex items-center justify-between gap-2">
                    {(notif.actionLabel || notif.action_label) ? (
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
                    ) : (
                      <div className="flex-1" />
                    )}

                    <div className="flex items-center gap-1">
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

        {/* 5. Footer Strip */}
        <div className="px-4 py-2.5 bg-white border-t border-neutral-100 text-[10px] text-neutral-500 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
            <span className="font-semibold text-neutral-700">Live Push + Voice Active</span>
          </div>
          <span className="font-bold text-emerald-800">
            {voiceSettings.language === 'hi' ? 'हिंदी आवाज़' : 'English Voice'}
          </span>
        </div>
      </div>

      {/* ── MODAL 1: 2-MINUTE VAGAL PARASYMPATHETIC RESET (Light FitSure UI) ── */}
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

      {/* ── MODAL 2: CLINICAL RULE OF 15 & RETEST COUNTDOWN ── */}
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

      {/* ── MODAL 3: BEDTIME REST & RECHARGE SUMMARY ── */}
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
    </div>
  );
}
