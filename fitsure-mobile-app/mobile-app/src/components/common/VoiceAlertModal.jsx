import React, { useState, useEffect, useRef } from 'react';
import { voiceAlertService, VOICE_SETTINGS_EVENT } from '../../services/voiceAlertService';

export function VoiceAlertModal({
  isOpen,
  type = 'medicine', // 'medicine' | 'meal' | 'emergency'
  title,
  subtitle,
  data = {},
  onTake,
  onNotTaken,
  onSnooze,
  onSkip,
  onSos,
  onClose,
}) {
  const [settings, setSettings] = useState(() => voiceAlertService.getSettings());
  const [stage, setStage] = useState('playing'); // 'playing' | 'listening' | 'confirmed' | 'idle'
  const [transcript, setTranscript] = useState('');
  const [countdown, setCountdown] = useState(8);
  const [feedback, setFeedback] = useState('');
  const [micNote, setMicNote] = useState('');
  const timerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const actedRef = useRef(false);

  useEffect(() => {
    const sync = (e) => setSettings(e?.detail || voiceAlertService.getSettings());
    window.addEventListener(VOICE_SETTINGS_EVENT, sync);
    window.addEventListener('fitsure:voice-settings', sync);
    return () => {
      window.removeEventListener(VOICE_SETTINGS_EVENT, sync);
      window.removeEventListener('fitsure:voice-settings', sync);
    };
  }, []);

  const lang = settings.language || 'en';
  const isHi = lang === 'hi';

  const startListeningWindow = (overrideLang) => {
    if (actedRef.current) return;
    if (!voiceAlertService.isSpeechRecognitionSupported()) {
      setStage('idle');
      return;
    }
    const activeLang = overrideLang || voiceAlertService.getSettings().language;
    setStage('listening');
    setMicNote('');
    setTranscript('');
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
      lang: activeLang,
      timeoutSeconds: 8,
      onTranscript: (text) => setTranscript(text),
      onCommand: (command) => {
        handleVoiceCommand(command, activeLang);
      },
      onTimeout: () => {
        if (!actedRef.current) {
          setStage('idle');
          setMicNote(activeLang === 'hi' ? 'आवाज़ नहीं मिली — नीचे बटन दबाएँ या फिर बोलें' : 'No reply heard — tap a button or Speak');
        }
      },
      onError: (err) => {
        if (!actedRef.current) {
          setStage('idle');
          const code = err?.error || '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setMicNote(activeLang === 'hi' ? 'माइक्रोफ़ोन अनुमति नहीं मिली — बटन से चुनें' : 'Mic permission blocked — use buttons below');
          } else if (code === 'no-speech') {
            setMicNote(activeLang === 'hi' ? 'कोई आवाज़ नहीं सुनी — फिर बोलें या बटन दबाएँ' : 'No speech detected — tap Speak or a button');
          } else {
            setMicNote(activeLang === 'hi' ? 'आवाज़ पहचान उपलब्ध नहीं — बटन से चुनें' : 'Tap Speak or choose an option below');
          }
        }
      },
    });
  };

  useEffect(() => {
    if (!isOpen) {
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      if (timerRef.current) clearInterval(timerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      actedRef.current = false;
      setStage('playing');
      setTranscript('');
      setFeedback('');
      setMicNote('');
      setCountdown(8);
      return;
    }

    actedRef.current = false;
    const currentSettings = voiceAlertService.getSettings();
    setSettings(currentSettings);
    setStage('playing');
    setMicNote('');

    voiceAlertService.playChime(type);

    const spokenText = voiceAlertService.buildPrompt({
      type,
      title,
      subtitle,
      lang: currentSettings.language,
    });

    const timer = setTimeout(() => {
      if (actedRef.current) return;
      if (currentSettings.enabled) {
        voiceAlertService.speak(spokenText, {
          lang: currentSettings.language,
          onEnd: () => {
            if (actedRef.current) return;
            if (currentSettings.autoListen !== false) {
              startListeningWindow(currentSettings.language);
            } else {
              setStage('idle');
            }
          },
        });
      } else {
        setStage('idle');
      }
    }, 450);

    return () => {
      clearTimeout(timer);
      voiceAlertService.stopSpeaking();
      voiceAlertService.stopListening();
      if (timerRef.current) clearInterval(timerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [isOpen, type, title, subtitle]);

  const handleToggleLanguage = (nextLang) => {
    if (actedRef.current) return;
    const updated = voiceAlertService.saveSettings({ language: nextLang });
    setSettings(updated);
    voiceAlertService.stopSpeaking();
    voiceAlertService.stopListening();
    if (timerRef.current) clearInterval(timerRef.current);

    if (updated.enabled) {
      setStage('playing');
      const spokenText = voiceAlertService.buildPrompt({ type, title, subtitle, lang: nextLang });
      voiceAlertService.speak(spokenText, {
        lang: nextLang,
        onEnd: () => {
          if (actedRef.current) return;
          if (updated.autoListen !== false) {
            startListeningWindow(nextLang);
          } else {
            setStage('idle');
          }
        },
      });
    }
  };

  const handleVoiceCommand = async (command, activeLang = lang) => {
    if (actedRef.current) return;
    actedRef.current = true;

    if (timerRef.current) clearInterval(timerRef.current);
    voiceAlertService.stopListening();

    const reply = voiceAlertService.buildReplySpeech(command, { title, lang: activeLang });

    // 1. Update UI confirmation state immediately
    setStage('confirmed');
    if (command === 'TAKE') {
      setFeedback(activeLang === 'hi' ? '✓ दवाई ली गई दर्ज!' : '✓ Marked as Taken!');
    } else if (command === 'NOT_TAKEN') {
      setFeedback(activeLang === 'hi' ? '⏰ ठीक है, नहीं ली गई — 15 मिनट बाद याद दिलाएंगे' : '⏰ Marked Not Taken — reminder set in 15m');
    } else if (command === 'SNOOZE') {
      setFeedback(activeLang === 'hi' ? '⏰ 15 मिनट बाद फिर याद दिलाएंगे' : '⏰ Snoozed for 15 minutes');
    } else if (command === 'SKIP') {
      setFeedback(activeLang === 'hi' ? 'आज के लिए छोड़ा गया' : 'Skipped for today');
    } else if (command === 'SOS') {
      setFeedback(activeLang === 'hi' ? '🚨 अभिभावकों को सूचित किया जा रहा है...' : '🚨 Calling Guardian Circle...');
    }

    // 2. Execute the backend/state action IMMEDIATELY (never wait for TTS onEnd!)
    try {
      if (command === 'TAKE') await onTake?.(data);
      else if (command === 'NOT_TAKEN') await (onNotTaken ? onNotTaken(data) : onSnooze?.(data));
      else if (command === 'SNOOZE') await onSnooze?.(data);
      else if (command === 'SKIP') await (onSkip ? onSkip(data) : onSnooze?.(data));
      else if (command === 'SOS') await onSos?.(data);
    } catch (err) {
      console.warn('Voice action handler error:', err);
    }

    // 3. Speak confirmation and close reliably
    let closed = false;
    const finishClose = () => {
      if (closed) return;
      closed = true;
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      onClose?.();
    };

    closeTimerRef.current = setTimeout(finishClose, 2600);

    if (settings.enabled && reply) {
      voiceAlertService.speak(reply, {
        lang: activeLang,
        onEnd: () => {
          setTimeout(finishClose, 250);
        },
      });
    } else {
      setTimeout(finishClose, 900);
    }
  };

  if (!isOpen) return null;

  const isEmergency = type === 'emergency';
  const isMeal = type === 'meal';

  const headerTone = isEmergency
    ? 'bg-red-50 border-red-100'
    : isMeal
    ? 'bg-limeSoft border-limeBright/30'
    : 'bg-amber-50/80 border-amber-200/70';

  const iconTone = isEmergency
    ? 'bg-red-100 text-red-700'
    : 'bg-[#97E432] text-neutral-950';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white text-neutral-900 shadow-2xl border border-neutral-100 overflow-hidden transition-all duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className={`px-5 pt-4 pb-3.5 border-b ${headerTone}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${iconTone}`}>
                <span className="material-symbols-outlined text-[22px]">
                  {isEmergency ? 'emergency' : isMeal ? 'restaurant' : 'medication'}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className={`text-[10px] font-black uppercase tracking-wider ${isEmergency ? 'text-red-700' : 'text-emerald-900'}`}>
                    {isHi
                      ? isEmergency
                        ? 'आपातकालीन चेतावनी'
                        : isMeal
                        ? 'भोजन एवं पानी'
                        : 'दवाई का समय'
                      : isEmergency
                      ? 'Critical Safety Alert'
                      : isMeal
                      ? 'Meal & Hydration'
                      : 'Voice Medicine Alert'}
                  </span>
                  <span className={`w-2 h-2 rounded-full animate-ping ${isEmergency ? 'bg-red-500' : 'bg-emerald-600'}`}></span>
                </div>
                <h3 className="text-sm font-black text-neutral-900 tracking-tight truncate">{title}</h3>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center bg-white/90 border border-neutral-200 rounded-full p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => handleToggleLanguage('en')}
                  className={`px-2 py-0.5 rounded-full transition cursor-pointer ${
                    lang === 'en' ? 'bg-[#97E432] text-neutral-950' : 'text-neutral-500 hover:text-neutral-900'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleLanguage('hi')}
                  className={`px-2 py-0.5 rounded-full transition cursor-pointer ${
                    lang === 'hi' ? 'bg-[#97E432] text-neutral-950' : 'text-neutral-500 hover:text-neutral-900'
                  }`}
                >
                  हिंदी
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-7 h-7 rounded-full bg-white/90 border border-neutral-200 text-neutral-500 hover:text-neutral-900 flex items-center justify-center text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-neutral-600 leading-relaxed font-semibold">
            {subtitle || (isHi ? 'आपकी निर्धारित खुराक का समय हो गया है।' : 'Scheduled dose due now — take with water.')}
          </p>

          {/* Voice Visualizer Box */}
          <div className="rounded-2xl p-3.5 bg-neutral-50 border border-neutral-200/80 flex flex-col items-center justify-center gap-2">
            {stage === 'listening' ? (
              <>
                <div className="flex items-center gap-1.5 py-1">
                  <span className="w-1.5 h-5 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                  <span className="w-1.5 h-9 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                  <span className="w-1.5 h-7 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
                  <span className="w-1.5 h-9 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: '450ms' }}></span>
                  <span className="w-1.5 h-4 bg-[#97E432] rounded-full animate-bounce" style={{ animationDelay: '600ms' }}></span>
                </div>
                <p className="text-xs font-bold text-emerald-900 flex items-center gap-1 text-center">
                  <span className="material-symbols-outlined text-[16px] text-emerald-700">mic</span>
                  <span>
                    {isHi
                      ? `सुन रहे हैं (${countdown}s)... "ले लिया" या "नहीं लिया" बोलें`
                      : `Listening (${countdown}s)... Say "Taken" or "Not taken"`}
                  </span>
                </p>
                {transcript && (
                  <p className="text-[11px] text-neutral-700 italic bg-white px-3 py-1 rounded-full border border-neutral-200">
                    &ldquo;{transcript}&rdquo;
                  </p>
                )}
              </>
            ) : stage === 'confirmed' ? (
              <div className="py-2 text-center text-emerald-800 font-bold text-xs flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[20px] text-emerald-600">check_circle</span>
                <span>{feedback}</span>
              </div>
            ) : (
              <div className="py-1 text-center space-y-1">
                <div className="flex items-center justify-center gap-2 text-neutral-700 text-xs font-semibold">
                  <span className="material-symbols-outlined text-[18px] text-emerald-700">volume_up</span>
                  <span>
                    {isHi
                      ? 'आवाज़ अलर्ट सक्रिय · बोलें या नीचे बटन दबाएँ'
                      : 'Voice reminder active · Speak or tap below'}
                  </span>
                </div>
                {micNote && (
                  <p className="text-[10px] font-semibold text-amber-700">{micNote}</p>
                )}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="space-y-2">
            {!isEmergency ? (
              <>
                <button
                  type="button"
                  onClick={() => handleVoiceCommand('TAKE', lang)}
                  className="w-full py-3 px-4 rounded-2xl bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs shadow-glow-lime flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">check_circle</span>
                  <span>{isHi ? 'दवाई ले ली (बोलें "ले लिया")' : 'Mark as Taken (Say "Taken")'}</span>
                </button>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleVoiceCommand('NOT_TAKEN', lang)}
                    className="py-2.5 px-2 rounded-2xl bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-900 font-bold text-[11px] flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">snooze</span>
                    <span>{isHi ? 'नहीं ली (15m)' : 'Not Taken'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVoiceCommand('SKIP', lang)}
                    className="py-2.5 px-2 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-[11px] flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">close</span>
                    <span>{isHi ? 'छोड़ें' : 'Skip'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startListeningWindow(lang)}
                    className="py-2.5 px-2 rounded-2xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-900 font-bold text-[11px] flex items-center justify-center gap-1 transition cursor-pointer"
                    title={isHi ? 'बोलकर उत्तर दें' : 'Speak now'}
                  >
                    <span className="material-symbols-outlined text-[15px]">mic</span>
                    <span>{isHi ? 'बोलें' : 'Speak'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleVoiceCommand('SOS', lang)}
                  className="w-full py-3 px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-black text-xs shadow-md flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">sos</span>
                  <span>{isHi ? 'अभिभावक SOS भेजें (बोलें "मदद")' : 'Dispatch Guardian SOS (Say "Help")'}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full py-2.5 px-4 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-xs text-center cursor-pointer"
                >
                  {isHi ? 'मैं ठीक हूँ / बंद करें' : 'I am Safe / Dismiss'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default VoiceAlertModal;
