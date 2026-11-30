import React, { useState, useEffect, useRef } from 'react';
import { voiceAlertService } from '../../services/voiceAlertService';

export function VoiceAlertModal({
  isOpen,
  type = 'medicine', // 'medicine' | 'meal' | 'emergency'
  title,
  subtitle,
  data = {},
  onTake,
  onSnooze,
  onSkip,
  onSos,
  onClose,
}) {
  const [stage, setStage] = useState('playing'); // 'playing' | 'listening' | 'confirmed'
  const [transcript, setTranscript] = useState('');
  const [countdown, setCountdown] = useState(8);
  const [feedback, setFeedback] = useState('');
  const timerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      if (timerRef.current) clearInterval(timerRef.current);
      setStage('playing');
      setTranscript('');
      setFeedback('');
      setCountdown(8);
      return;
    }

    // 1. Play initial gentle chime
    voiceAlertService.playChime(type);

    // 2. Formulate spoken prompt text
    let spokenText = '';
    if (type === 'medicine') {
      spokenText = `Time for your ${title}. ${subtitle || 'Please take with water'}. Say 'Taken' to mark as taken, or say 'Snooze'.`;
    } else if (type === 'meal') {
      spokenText = `Time for your meal: ${title}. ${subtitle || 'Remember your water and balanced nutrition'}. Say 'Done' or 'Snooze'.`;
    } else if (type === 'emergency') {
      spokenText = `Emergency alert: ${title}. Say 'Help' or tap SOS to dispatch your guardian circle immediately.`;
    }

    // 3. Speak the prompt aloud
    const timer = setTimeout(() => {
      voiceAlertService.speak(spokenText, {
        onEnd: () => {
          // 4. Start 8-second speech recognition listening
          startListeningWindow();
        },
      });
    }, 450);

    return () => {
      clearTimeout(timer);
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isOpen, type, title, subtitle]);

  const startListeningWindow = () => {
    setStage('listening');
    setCountdown(8);

    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          clearInterval(timerRef.current);
          return 0;
        }
        return c - 1;
      });
    }, 1000);

    voiceAlertService.startListening({
      timeoutSeconds: 8,
      onTranscript: (text) => setTranscript(text),
      onCommand: (command) => {
        handleVoiceCommand(command);
      },
      onTimeout: () => {
        setStage('idle');
      },
      onError: () => {
        setStage('idle');
      },
    });
  };

  const handleVoiceCommand = (command) => {
    if (timerRef.current) clearInterval(timerRef.current);

    if (command === 'TAKE') {
      setStage('confirmed');
      setFeedback(`✓ Marked as Taken!`);
      voiceAlertService.speak(`Marked ${title} as taken. Great job!`, {
        onEnd: () => {
          onTake?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SNOOZE') {
      setStage('confirmed');
      setFeedback(`⏰ Snoozed for 15 minutes`);
      voiceAlertService.speak(`Okay, I will remind you again in 15 minutes.`, {
        onEnd: () => {
          onSnooze?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SKIP') {
      setStage('confirmed');
      setFeedback(`Skipped`);
      voiceAlertService.speak(`Dose marked as skipped for today.`, {
        onEnd: () => {
          onSkip?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SOS') {
      setStage('confirmed');
      setFeedback(`🚨 Calling Guardian Circle...`);
      voiceAlertService.speak(`Emergency protocol activated. Alerting your designated guardians now.`, {
        onEnd: () => {
          onSos?.(data);
          onClose?.();
        },
      });
    }
  };

  if (!isOpen) return null;

  const isEmergency = type === 'emergency';
  const isMeal = type === 'meal';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-sm rounded-3xl p-5 shadow-2xl transition-all duration-300 border ${
          isEmergency
            ? 'bg-rose-950 text-white border-rose-600'
            : isMeal
            ? 'bg-[#1b2a12] text-white border-lime-700'
            : 'bg-[#121c24] text-white border-sky-800'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header & Type Icon */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                isEmergency
                  ? 'bg-red-500/20 text-red-400'
                  : isMeal
                  ? 'bg-[#97E432]/20 text-[#97E432]'
                  : 'bg-sky-500/20 text-sky-400'
              }`}
            >
              <span className="material-symbols-outlined text-[24px]">
                {isEmergency ? 'emergency' : isMeal ? 'restaurant' : 'medication'}
              </span>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-white/60">
                  {isEmergency ? 'Critical Safety Alert' : isMeal ? 'Meal & Hydration' : 'Prescription Reminder'}
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
              </div>
              <h3 className="text-sm font-bold text-white tracking-tight">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-white/10 text-white/70 hover:text-white flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Subtitle / Dosage instructions */}
        <div className="py-3">
          <p className="text-xs text-white/80 leading-relaxed font-medium">
            {subtitle || 'Scheduled dose due now'}
          </p>
        </div>

        {/* Listening Voice Bar / Audio Visualizer */}
        <div className="rounded-2xl p-3 bg-white/5 border border-white/10 flex flex-col items-center justify-center gap-2 mb-4">
          {stage === 'listening' ? (
            <>
              <div className="flex items-center gap-1.5 py-1">
                <span className="w-1.5 h-6 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                <span className="w-1.5 h-10 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                <span className="w-1.5 h-8 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
                <span className="w-1.5 h-10 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '450ms' }}></span>
                <span className="w-1.5 h-5 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '600ms' }}></span>
              </div>
              <p className="text-xs font-bold text-[#97E432] flex items-center gap-1">
                <span className="material-symbols-outlined text-[16px]">mic</span>
                <span>Listening ({countdown}s)... Say &ldquo;Taken&rdquo; or &ldquo;Snooze&rdquo;</span>
              </p>
              {transcript && (
                <p className="text-[11px] text-white/90 italic bg-black/40 px-3 py-1 rounded-full border border-white/10">
                  &ldquo;{transcript}&rdquo;
                </p>
              )}
            </>
          ) : stage === 'confirmed' ? (
            <div className="py-2 text-center text-emerald-400 font-bold text-xs flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[20px]">check_circle</span>
              <span>{feedback}</span>
            </div>
          ) : (
            <div className="py-2 flex items-center gap-2 text-white/70 text-xs">
              <span className="material-symbols-outlined text-[18px] text-[#97E432]">volume_up</span>
              <span>Spoken alert active · Tap or speak to respond</span>
            </div>
          )}
        </div>

        {/* Touch Action Buttons (One-Tap Backup) */}
        <div className="space-y-2">
          {!isEmergency ? (
            <>
              <button
                type="button"
                onClick={() => handleVoiceCommand('TAKE')}
                className="w-full py-3 px-4 rounded-2xl bg-[#97E432] hover:bg-[#85d422] text-neutral-950 font-black text-xs shadow-md flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                <span>Mark as Taken (Voice &ldquo;Taken&rdquo;)</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleVoiceCommand('SNOOZE')}
                  className="flex-1 py-2.5 px-3 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">snooze</span>
                  <span>Snooze 15m</span>
                </button>
                <button
                  type="button"
                  onClick={() => startListeningWindow()}
                  className="py-2.5 px-3 rounded-2xl bg-white/10 hover:bg-white/20 text-[#97E432] font-bold text-[11px] flex items-center justify-center gap-1 transition cursor-pointer"
                  title="Speak now"
                >
                  <span className="material-symbols-outlined text-[16px]">mic</span>
                  <span>Speak</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleVoiceCommand('SOS')}
                className="w-full py-3 px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-black text-xs shadow-lg flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">sos</span>
                <span>Dispatch Guardian SOS Alert (Voice &ldquo;Help&rdquo;)</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-2xl bg-white/10 text-white/70 font-semibold text-xs text-center cursor-pointer"
              >
                I am Safe / False Alarm
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default VoiceAlertModal;
