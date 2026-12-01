import React, { useState, useEffect, useRef } from 'react';
import { voiceAlertService, VOICE_LANGUAGES } from '../../services/voiceAlertService';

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
  const [stage, setStage] = useState('playing'); // 'playing' | 'listening' | 'confirmed' | 'idle'
  const [transcript, setTranscript] = useState('');
  const [countdown, setCountdown] = useState(8);
  const [feedback, setFeedback] = useState('');
  const [lang, setLang] = useState(() => voiceAlertService.getLanguage());
  const timerRef = useRef(null);

  const speakCurrent = (langCode = lang) => {
    const tpl = voiceAlertService.getTemplate(langCode);
    let spokenText = '';
    if (type === 'medicine') {
      spokenText = tpl.medicine(title, subtitle || '');
    } else if (type === 'emergency') {
      spokenText = tpl.emergency(title, subtitle || '');
    } else {
      spokenText = tpl.general(title, subtitle || '');
    }
    voiceAlertService.playChime(type);
    voiceAlertService.speak(spokenText, {
      languageCode: langCode,
      onEnd: () => {
        if (voiceAlertService.isSpeechRecognitionSupported()) {
          startListeningWindow(langCode);
        } else {
          setStage('idle');
        }
      },
    });
  };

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

    const currentLang = voiceAlertService.getLanguage();
    setLang(currentLang);
    const timer = setTimeout(() => speakCurrent(currentLang), 350);

    return () => {
      clearTimeout(timer);
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isOpen, type, title, subtitle]);

  const startListeningWindow = (langCode = lang) => {
    if (!voiceAlertService.isSpeechRecognitionSupported()) {
      setStage('idle');
      return;
    }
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
      languageCode: langCode,
      timeoutSeconds: 8,
      onTranscript: (text) => setTranscript(text),
      onCommand: (command) => handleVoiceCommand(command),
      onTimeout: () => setStage('idle'),
      onError: () => setStage('idle'),
    });
  };

  const handleVoiceCommand = (command) => {
    if (timerRef.current) clearInterval(timerRef.current);
    const tpl = voiceAlertService.getTemplate(lang);

    if (command === 'TAKE') {
      setStage('confirmed');
      setFeedback('Marked as Taken');
      voiceAlertService.speak(tpl.takenConfirm(title), {
        languageCode: lang,
        onEnd: () => {
          onTake?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SNOOZE') {
      setStage('confirmed');
      setFeedback('Snoozed for 15 minutes');
      voiceAlertService.speak(tpl.snoozeConfirm(), {
        languageCode: lang,
        onEnd: () => {
          onSnooze?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SKIP') {
      setStage('confirmed');
      setFeedback('Skipped for today');
      voiceAlertService.speak(tpl.skipConfirm(), {
        languageCode: lang,
        onEnd: () => {
          onSkip?.(data);
          onClose?.();
        },
      });
    } else if (command === 'SOS') {
      setStage('confirmed');
      setFeedback('Opening Emergency SOS');
      voiceAlertService.speak(tpl.sosConfirm(), {
        languageCode: lang,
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
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in select-none"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-sm rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border bg-white text-neutral-900 ${
          isEmergency ? 'border-red-300' : 'border-neutral-200'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-neutral-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                isEmergency
                  ? 'bg-red-50 text-red-600'
                  : isMeal
                  ? 'bg-lime-100 text-lime-800'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              <span className="material-symbols-outlined text-[22px]">
                {isEmergency ? 'emergency' : isMeal ? 'restaurant' : 'medication'}
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                {isEmergency ? 'FitSure Urgent Alert' : isMeal ? 'FitSure Meal Guide' : 'FitSure Voice Reminder'}
              </p>
              <h3 className="text-sm font-black text-neutral-900 truncate">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200 font-bold flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="py-3 flex items-center justify-between gap-2">
          <p className="text-xs text-neutral-600 leading-snug font-medium flex-1">
            {subtitle || 'Scheduled dose due now'}
          </p>
          <select
            aria-label="Language"
            value={lang}
            onChange={(e) => {
              const next = voiceAlertService.setLanguage(e.target.value);
              setLang(next);
              speakCurrent(next);
            }}
            className="px-2 py-1 rounded-xl bg-neutral-100 border border-neutral-200 text-[11px] font-bold text-neutral-800 cursor-pointer shrink-0"
          >
            {VOICE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.nativeLabel}</option>
            ))}
          </select>
        </div>

        <div className="rounded-2xl p-3 bg-neutral-50 border border-neutral-100 flex flex-col items-center justify-center gap-2 mb-4">
          {stage === 'listening' ? (
            <>
              <div className="flex items-center gap-1.5 py-1">
                <span className="w-1.5 h-5 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-1.5 h-8 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-1.5 h-6 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                <span className="w-1.5 h-8 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '450ms' }} />
              </div>
              <p className="text-xs font-bold text-emerald-800 flex items-center gap-1">
                <span className="material-symbols-outlined text-[16px]">mic</span>
                <span>Listening ({countdown}s)… Say &ldquo;Taken&rdquo; or &ldquo;Snooze&rdquo;</span>
              </p>
              {transcript && (
                <p className="text-[11px] text-neutral-700 italic bg-white px-3 py-1 rounded-full border border-neutral-200">
                  &ldquo;{transcript}&rdquo;
                </p>
              )}
            </>
          ) : stage === 'confirmed' ? (
            <div className="py-1.5 text-center text-emerald-700 font-bold text-xs flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[20px]">check_circle</span>
              <span>{feedback}</span>
            </div>
          ) : (
            <div className="py-1.5 flex items-center justify-between w-full gap-2 text-neutral-700 text-xs">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-emerald-700">volume_up</span>
                <span className="font-semibold">AI voice active in {voiceAlertService.getLanguageMeta(lang).nativeLabel}</span>
              </div>
              <button type="button" onClick={() => speakCurrent(lang)} className="text-[11px] font-bold text-emerald-800 underline cursor-pointer">Replay</button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          {!isEmergency ? (
            <>
              <button
                type="button"
                onClick={() => handleVoiceCommand('TAKE')}
                className="w-full py-3 px-4 rounded-2xl bg-[#97E432] hover:bg-[#85d422] text-neutral-950 font-black text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                <span>Mark as Taken</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleVoiceCommand('SNOOZE')}
                  className="flex-1 py-2.5 px-3 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">snooze</span>
                  <span>Snooze 15m</span>
                </button>
                <button
                  type="button"
                  onClick={() => startListeningWindow(lang)}
                  className="py-2.5 px-3.5 rounded-2xl bg-neutral-900 text-white font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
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
                className="w-full py-3 px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-black text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">sos</span>
                <span>Open Emergency SOS</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-2xl bg-neutral-100 text-neutral-700 font-semibold text-xs text-center cursor-pointer"
              >
                I am Safe
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default VoiceAlertModal;
