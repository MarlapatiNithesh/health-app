import React, { useState, useEffect } from 'react';
import { AlertTriangle, Footprints, Pill, Moon, X, ChevronRight, Volume2 } from 'lucide-react';
import { voiceAlertService } from '../../services/voiceAlertService';

export function HeadsUpNotificationBanner({ onOpenNotificationCenter, onActionClick, onVoiceClick }) {
  const [currentNotif, setCurrentNotif] = useState(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let dismissTimer = null;

    const handleNewNotif = (e) => {
      const notif = e?.detail;
      if (!notif) return;

      setCurrentNotif(notif);
      setVisible(true);

      const voiceText = (voiceAlertService.isVoiceEnabled() && !notif.__voiceHandledByModal)
        ? voiceAlertService.formatNotificationSpeech(notif)
        : '';
      const langMeta = voiceAlertService.getLanguageMeta();

      // Dispatch native Android notification (+ voice speech when enabled)
      if (typeof window !== 'undefined' && window.ReactNativeWebView) {
        try {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'POP_NATIVE_NOTIFICATION',
              payload: {
                title: String(notif.title || 'FitSure Reminder').replace(/MediBot\s*Care/gi, 'FitSure').replace(/MediBot/gi, 'FitSure'),
                body: String(notif.body || '').replace(/MediBot/gi, 'FitSure'),
                priority: notif.priority,
                category: notif.category,
                voiceText,
                languageTag: langMeta.tag,
                data: notif,
              },
            }),
          );
        } catch {}
      } else if (voiceText && (notif.priority === 'critical' || notif.category === 'emergency_protocol' || notif.category === 'safety_alert' || notif.metadata?.type?.startsWith('guardian_'))) {
        voiceAlertService.speak(voiceText).catch(() => {});
      }

      if (dismissTimer) clearTimeout(dismissTimer);
      // Keep critical alerts visible until acted on; auto-dismiss others after 12s
      if (notif.priority !== 'critical') {
        dismissTimer = setTimeout(() => {
          setVisible(false);
        }, 12000);
      }
    };

    const handleNativeTap = () => {
      if (typeof onOpenNotificationCenter === 'function') {
        onOpenNotificationCenter();
      }
    };

    const handleDismiss = (e) => {
      const { id, sourceRefId } = e?.detail || {};
      if (!id && !sourceRefId) {
        setVisible(false);
        return;
      }
      setCurrentNotif((cur) => {
        if (cur && ((id && cur.id === id) || (sourceRefId && cur.sourceRefId === sourceRefId))) {
          setVisible(false);
        }
        return cur;
      });
    };

    window.addEventListener('newLiveNotification', handleNewNotif);
    window.addEventListener('nativeNotificationTap', handleNativeTap);
    window.addEventListener('fitsure:dismiss-heads-up', handleDismiss);

    return () => {
      if (dismissTimer) clearTimeout(dismissTimer);
      window.removeEventListener('newLiveNotification', handleNewNotif);
      window.removeEventListener('nativeNotificationTap', handleNativeTap);
      window.removeEventListener('fitsure:dismiss-heads-up', handleDismiss);
    };
  }, [onOpenNotificationCenter]);

  if (!visible || !currentNotif) return null;

  const isCritical =
    currentNotif.priority === 'critical' ||
    currentNotif.category === 'emergency_protocol' ||
    currentNotif.category === 'safety_alert';
  const isMedibot =
    currentNotif.category === 'chrono_regimen' ||
    currentNotif.category === 'medication_reminder';
  const isSleep = currentNotif.category === 'sleep_guard';
  const cleanTitle = String(currentNotif.title || '').replace(/MediBot\s*Care/gi, 'FitSure').replace(/MediBot/gi, 'FitSure');
  const cleanBody = String(currentNotif.body || '').replace(/MediBot/gi, 'FitSure');

  // FitSure light clinical palette matching HomeScreen & CareScreen
  let cardTone = 'bg-white/95 border-neutral-200 shadow-2xl';
  let badgeTone = 'bg-limeSoft text-emerald-900 border-limeBright/40';
  let iconWrapTone = 'bg-limeSoft text-emerald-900';
  let dotColor = 'bg-emerald-600';
  let badgeLabel = 'Care Update';
  let Icon = Footprints;

  if (isCritical) {
    cardTone = 'bg-red-50/95 border-red-300 shadow-2xl';
    badgeTone = 'bg-red-100 text-red-800 border-red-200';
    iconWrapTone = 'bg-red-100 text-red-700';
    dotColor = 'bg-red-600';
    badgeLabel = 'Urgent Alert';
    Icon = AlertTriangle;
  } else if (isMedibot) {
    cardTone = 'bg-amber-50/95 border-amber-200 shadow-2xl';
    badgeTone = 'bg-amber-100 text-amber-900 border-amber-200';
    iconWrapTone = 'bg-[#97E432] text-neutral-950';
    dotColor = 'bg-amber-600';
    badgeLabel = 'Medicine Due';
    Icon = Pill;
  } else if (isSleep) {
    cardTone = 'bg-white/95 border-slate-200 shadow-2xl';
    badgeTone = 'bg-slate-100 text-slate-800 border-slate-200';
    iconWrapTone = 'bg-slate-100 text-slate-700';
    dotColor = 'bg-slate-600';
    badgeLabel = 'Sleep Guard';
    Icon = Moon;
  }

  return (
    <div className="fixed top-3 left-3 right-3 z-50 max-w-[410px] mx-auto animate-in slide-in-from-top-6 duration-300 ease-out">
      <div
        className={`relative overflow-hidden backdrop-blur-xl border ${cardTone} rounded-2xl p-3.5 transition-all cursor-pointer`}
        onClick={() => {
          setVisible(false);
          if (typeof onOpenNotificationCenter === 'function') onOpenNotificationCenter();
        }}
      >
        {/* Top Header Row */}
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dotColor}`} />
              <span className={`relative inline-flex rounded-full h-2 w-2 ${dotColor}`} />
            </span>
            <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${badgeTone}`}>
              {badgeLabel}
            </span>
            <span className="text-[10px] text-neutral-500 font-semibold truncate">
              Just now · FitSure
            </span>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setVisible(false);
            }}
            aria-label="Dismiss notification"
            className="p-1 rounded-full text-neutral-400 hover:text-neutral-800 hover:bg-neutral-200/60 transition shrink-0 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex items-start gap-2.5">
          <div className={`w-9 h-9 rounded-xl shrink-0 mt-0.5 flex items-center justify-center shadow-xs ${iconWrapTone}`}>
            <Icon size={18} />
          </div>

          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-black text-neutral-900 leading-tight truncate">
              {cleanTitle}
            </h4>
            <p className="text-[11px] text-neutral-600 line-clamp-2 mt-0.5 leading-snug font-medium">
              {cleanBody}
            </p>

            {/* Action Buttons */}
            <div className="mt-2.5 flex items-center gap-2">
              {currentNotif.actionLabel && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActionClick?.(currentNotif, currentNotif.actionLabel);
                    setVisible(false);
                  }}
                  className={`flex-1 py-1.5 px-3 rounded-xl text-[11px] font-black tracking-tight shadow-xs transition flex items-center justify-center gap-1 cursor-pointer active:scale-95 ${
                    isCritical
                      ? 'bg-red-600 hover:bg-red-700 text-white'
                      : 'bg-[#97E432] hover:bg-limeAccent text-neutral-950 shadow-glow-lime'
                  }`}
                >
                  <span>{currentNotif.actionLabel}</span>
                  <ChevronRight size={12} />
                </button>
              )}

              {typeof onVoiceClick === 'function' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setVisible(false);
                    onVoiceClick(currentNotif);
                  }}
                  className="py-1.5 px-2.5 rounded-xl bg-white border border-emerald-200 text-emerald-900 hover:bg-emerald-50 text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition shrink-0"
                  title="Listen & reply by voice"
                >
                  <Volume2 size={13} className="text-emerald-700" />
                  <span>Voice</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
