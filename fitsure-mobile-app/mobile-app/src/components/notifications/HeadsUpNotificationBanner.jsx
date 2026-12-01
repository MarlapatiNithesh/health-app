import React, { useState, useEffect } from 'react';
import { AlertTriangle, Footprints, Pill, Moon, X, Volume2 } from 'lucide-react';
import { voiceAlertService } from '../../services/voiceAlertService';

export function HeadsUpNotificationBanner({ onOpenNotificationCenter, onActionClick }) {
  const [currentNotif, setCurrentNotif] = useState(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let dismissTimer = null;
    const handleNewNotif = (e) => {
      const notif = e?.detail;
      if (!notif) return;

      setCurrentNotif(notif);
      setVisible(true);

      const voiceText = voiceAlertService.isVoiceEnabled()
        ? voiceAlertService.formatNotificationSpeech(notif)
        : '';
      const langMeta = voiceAlertService.getLanguageMeta();

      // Dispatch native Android notification (+ voice speech when enabled)
      let sentToNative = false;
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
          sentToNative = Boolean(voiceText);
        } catch {}
      }

      if (voiceAlertService.isVoiceEnabled()) {
        voiceAlertService.announceNotification(notif, { nativeAlreadyQueued: sentToNative });
      }

      if (dismissTimer) clearTimeout(dismissTimer);
      if (notif.priority !== 'critical') {
        dismissTimer = setTimeout(() => setVisible(false), 7500);
      }
    };

    const handleNativeTap = () => {
      if (typeof onOpenNotificationCenter === 'function') {
        onOpenNotificationCenter();
      }
    };

    window.addEventListener('newLiveNotification', handleNewNotif);
    window.addEventListener('nativeNotificationTap', handleNativeTap);

    return () => {
      if (dismissTimer) clearTimeout(dismissTimer);
      window.removeEventListener('newLiveNotification', handleNewNotif);
      window.removeEventListener('nativeNotificationTap', handleNativeTap);
    };
  }, [onOpenNotificationCenter]);

  if (!visible || !currentNotif) return null;

  const isCritical = currentNotif.priority === 'critical' || currentNotif.category === 'emergency_protocol';
  const isMed = currentNotif.category === 'chrono_regimen' || currentNotif.category === 'medication_reminder' || Boolean(currentNotif.metadata?.medication);
  const isSleep = currentNotif.category === 'sleep_guard';

  const Icon = isCritical ? AlertTriangle : isMed ? Pill : isSleep ? Moon : Footprints;
  const badgeText = isCritical ? 'Urgent Alert' : isMed ? 'FitSure Medicine' : isSleep ? 'Sleep Guard' : 'FitSure Live';
  const cardCls = isCritical ? 'border-red-300 bg-white' : 'border-neutral-200 bg-white/95';
  const iconCls = isCritical ? 'bg-red-50 text-red-600' : isMed ? 'bg-emerald-50 text-emerald-700' : 'bg-lime-50 text-lime-800';
  const cleanTitle = String(currentNotif.title || '').replace(/MediBot\s*Care/gi, 'FitSure').replace(/MediBot/gi, 'FitSure');
  const cleanBody = String(currentNotif.body || '').replace(/MediBot/gi, 'FitSure');

  return (
    <div className="fixed top-2 left-3 right-3 z-50 max-w-[430px] mx-auto animate-in slide-in-from-top-6 duration-300 ease-out">
      <div
        className={`relative overflow-hidden backdrop-blur-md border ${cardCls} rounded-2xl p-3.5 shadow-xl cursor-pointer`}
        onClick={() => onOpenNotificationCenter?.()}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full ${isCritical ? 'bg-red-100 text-red-700' : 'bg-[#97E432] text-neutral-950'}`}>
              {badgeText}
            </span>
            <span className="text-[10px] text-neutral-400 font-semibold truncate">Just now</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                voiceAlertService.announceNotification(currentNotif, { force: true });
              }}
              aria-label="Speak notification"
              className="p-1 rounded-full text-neutral-500 hover:bg-neutral-100 cursor-pointer"
            >
              <Volume2 size={14} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setVisible(false);
              }}
              className="p-1 rounded-full text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${iconCls}`}>
            <Icon size={18} />
          </div>

          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-black text-neutral-900 leading-tight truncate">{cleanTitle}</h4>
            <p className="text-[11px] text-neutral-600 line-clamp-2 mt-0.5 leading-snug">{cleanBody}</p>

            {currentNotif.actionLabel && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActionClick?.(currentNotif, currentNotif.actionLabel);
                    setVisible(false);
                  }}
                  className={`px-3 py-1.5 rounded-xl font-bold text-[11px] cursor-pointer ${isCritical ? 'bg-red-600 text-white' : 'bg-[#97E432] text-neutral-950'}`}
                >
                  {currentNotif.actionLabel}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
