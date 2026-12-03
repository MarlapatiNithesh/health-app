import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { pickMedia } from '../../native/nativeMedia';
import { voiceAlertService, VOICE_LANGUAGES } from '../../services/voiceAlertService';

// Dr. MediBot: a calm, simple chat. Your words sit in a soft bubble on the right; the answer is plain text, no box,
// and the next things you may want to ask appear underneath as small buttons. Chats are saved on the server.
const KEY = 'fitsure:medibot-chat';
const START = ['Explain my medicines', 'My sugar is high, what should I do?', 'What should I eat today?', 'I have a headache'];
const FOLLOW_UPS = ['Tell me more', 'What should I do now?', 'Should I see a doctor?'];
const dayName = (iso) => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
const hour = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

// Defensive client-side unwrapper so raw JSON envelopes ({message, followUp, isComplete}) or escaped "\n" never appear in chat UI.
function cleanDisplayText(raw) {
  let s = String(raw ?? '')
    .replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const tryParse = (candidate) => {
    try { return JSON.parse(candidate); } catch { }
    try { return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1').replace(/\r?\n/g, '\\n')); } catch { }
    return null;
  };
  let obj = null;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) obj = tryParse(fenced[1].trim());
  if (!obj) {
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const candidate = s.slice(start, end + 1);
      if (/"message"\s*:|"text"\s*:/.test(candidate)) obj = tryParse(candidate);
    }
  }
  if (obj && typeof obj === 'object') {
    const extracted = obj.message || obj.text;
    if (typeof extracted === 'string' && extracted.trim()) s = extracted;
  } else if (/"message"\s*:/.test(s)) {
    const m = s.match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/s)
      || s.match(/"message"\s*:\s*"([\s\S]*?)(?:","(?:spokenReply|followUp|isComplete)"|"\s*\}|$)/);
    if (m?.[1]) s = m[1];
  }
  return s
    .replace(/```(?:json)?[\s\S]*?```/gi, '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\s*\[(?:Record|Source)s?:[^\]]*\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Render headings (## / ###), bold (**...**), "- " / "1. " lists and paragraphs cleanly
function Words({ text }) {
  const cleaned = cleanDisplayText(text);
  const blocks = cleaned.split(/\n{2,}/);
  const inline = (t) => t.split(/(\*\*[^*]+\*\*)/g).map((part, j) => (/^\*\*[^*]+\*\*$/.test(part) ? <strong key={j} className="font-bold text-neutral-900">{part.slice(2, -2)}</strong> : part));
  return blocks.map((block, i) => {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) return null;
    if (lines.length === 1 && /^#{1,4}\s+/.test(lines[0])) {
      return <h4 key={i} className="text-[12px] font-extrabold text-neutral-900 pt-1">{inline(lines[0].replace(/^#{1,4}\s+/, ''))}</h4>;
    }
    const list = lines.every((l) => /^\s*([-•*]|\d+\.)\s+/.test(l));
    return list ? (
      <ul key={i} className="list-disc pl-4 space-y-0.5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-•*]|\d+\.)\s+/, ''))}</li>)}</ul>
    ) : (
      <p key={i}>{lines.map((l, j) => (
        <React.Fragment key={j}>
          {j > 0 && <br />}
          {/^#{1,4}\s+/.test(l) ? <strong className="font-bold text-neutral-900">{inline(l.replace(/^#{1,4}\s+/, ''))}</strong> : inline(l)}
        </React.Fragment>
      ))}</p>
    );
  });
}

function parseClinicalConsultationMessage(text) {
  if (!text) return { introText: '', sections: {} };

  let raw = text
    .replace(/###\s*Follow-up & Feedback Questions:[\s\S]*$/i, '')
    .replace(/^🎯\s*Primary Focus:.*$/im, '')
    .replace(/Was this consultation helpful for you\?[\s\S]*$/i, '')
    .replace(/Is there anything else concerning you[\s\S]*$/i, '')
    .trim();

  const sections = {};

  const impressionMatch = raw.match(/###\s*🩺?\s*Clinical Impression & Differential Considerations([\s\S]*?)(?=###|$)/i);
  if (impressionMatch) {
    sections.clinicalImpression = impressionMatch[1].trim();
    raw = raw.replace(impressionMatch[0], '');
  }

  const careMatch = raw.match(/###\s*🩹?\s*Practical At-Home Care & Supportive Relief([\s\S]*?)(?=###|$)/i);
  if (careMatch) {
    sections.atHomeCare = careMatch[1].trim();
    raw = raw.replace(careMatch[0], '');
  }

  const redFlagMatch = raw.match(/###\s*⚠️?\s*Red Flag Warning Signs[^\n]*([\s\S]*?)(?=###|$)/i);
  if (redFlagMatch) {
    sections.redFlags = redFlagMatch[1].trim();
    raw = raw.replace(redFlagMatch[0], '');
  }

  const nextStepsMatch = raw.match(/###\s*📋?\s*Recommended Next Clinical Steps([\s\S]*?)(?=###|$)/i);
  if (nextStepsMatch) {
    sections.nextSteps = nextStepsMatch[1].trim();
    raw = raw.replace(nextStepsMatch[0], '');
  }

  const medMatch = raw.match(/###\s*💊?\s*(?:Validated Medication|Approved Over-The-Counter|Medication Guidance)[\s\S]*?(?=###|$)/i);
  if (medMatch) {
    sections.medicationGuidance = medMatch[0].replace(/###\s*💊?[^\n]*\n?/, '').trim();
    raw = raw.replace(medMatch[0], '');
  }

  const dossierMatch = raw.match(/###\s*👨‍⚕️?\s*(?:Physician Clinical Dossier|Physician Dossier)[\s\S]*?(?=###|$)/i);
  if (dossierMatch) {
    sections.physicianDossier = dossierMatch[0].replace(/###\s*👨‍⚕️?[^\n]*\n?/, '').trim();
    raw = raw.replace(dossierMatch[0], '');
  }

  const introText = raw
    .replace(/^###.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { introText, sections };
}

function CollapsibleCard({
  title,
  icon,
  badgeText,
  badgeBg = 'bg-slate-200',
  badgeTextCol = 'text-slate-900',
  borderCol = 'border-slate-200',
  headerBg = 'bg-slate-50',
  defaultOpen = false,
  children,
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className={`rounded-2xl border ${borderCol} overflow-hidden shadow-xs transition-all duration-200 my-1.5`}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full flex items-center justify-between p-3 ${headerBg} text-left transition hover:brightness-95 cursor-pointer select-none`}
      >
        <span className="text-xs font-bold flex items-center gap-2 text-neutral-900">
          <span className="material-symbols-outlined text-[18px] text-neutral-700">{icon}</span>
          <span>{title}</span>
        </span>
        <div className="flex items-center gap-1.5">
          {badgeText && (
            <span className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${badgeBg} ${badgeTextCol}`}>
              {badgeText}
            </span>
          )}
          <span
            className="material-symbols-outlined text-[18px] text-neutral-500 transition-transform duration-200"
            style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
          >
            expand_more
          </span>
        </div>
      </button>
      {isOpen && <div className="p-3 pt-2 text-xs text-neutral-800 leading-relaxed bg-white border-t border-slate-100">{children}</div>}
    </div>
  );
}

export function MediBotScreen({ openSosModal }) {
  const [encounterId, setEncounterId] = useState(() => { try { return localStorage.getItem(KEY) || null; } catch { return null; } });
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState(null);
  const [selectedChips, setSelectedChips] = useState([]);
  const [feedbackByMsg, setFeedbackByMsg] = useState({});
  const [input, setInput] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState(null); // null = closed
  const [voiceMode, setVoiceMode] = useState(false);
  const [voicePhase, setVoicePhase] = useState('idle'); // idle | listening | thinking | speaking
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceLangPref, setVoiceLangPref] = useState('auto'); // 'auto' or language code (en, hi, te, ta, ...)
  const [detectedLang, setDetectedLang] = useState(() => {
    const m = voiceAlertService.getLanguageMeta();
    return { code: m.code, tag: m.tag, name: m.label || m.code };
  });
  const [speakingMsgId, setSpeakingMsgId] = useState(null);
  const bottom = useRef(null);
  const voiceModeRef = useRef(false);
  const abortRef = useRef(null);
  const resumeTimerRef = useRef(null);
  const silenceCountRef = useRef(0);
  const sendRef = useRef(null);
  const voiceLangPrefRef = useRef('auto');
  const detectedLangRef = useRef(detectedLang);
  const lastSubmittedRef = useRef({ text: '', at: 0 });

  useEffect(() => { voiceLangPrefRef.current = voiceLangPref; }, [voiceLangPref]);
  useEffect(() => { detectedLangRef.current = detectedLang; }, [detectedLang]);

  const clearVoiceTimers = () => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  };

  const stopAllVoiceActivity = ({ disableMode = false } = {}) => {
    clearVoiceTimers();
    try { abortRef.current?.abort(); } catch { }
    abortRef.current = null;
    voiceAlertService.stopListening();
    voiceAlertService.stopSpeaking();
    setSpeakingMsgId(null);
    setLiveTranscript('');
    if (disableMode) {
      voiceModeRef.current = false;
      setVoiceMode(false);
    }
    setVoicePhase('idle');
  };

  useEffect(() => {
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        const wasLive = voiceModeRef.current;
        stopAllVoiceActivity({ disableMode: true });
        if (wasLive) setError('Voice assistant paused in background. Tap Mic to resume.');
      }
    };
    const handleBackground = (ev) => {
      if (ev?.detail?.event === 'app_background') {
        const wasLive = voiceModeRef.current;
        stopAllVoiceActivity({ disableMode: true });
        if (wasLive) setError('Voice assistant paused in background. Tap Mic to resume.');
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('nativeSpeechEvent', handleBackground);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('nativeSpeechEvent', handleBackground);
      stopAllVoiceActivity({ disableMode: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remember = (id) => { setEncounterId(id); try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch { /* ignore */ } };
  const toMessages = (enc) => (enc?.messages ?? [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => {
      const cleaned = m.role === 'assistant' ? cleanDisplayText(m.content) : String(m.content ?? '');
      return {
        id: m.id,
        role: m.role,
        text: cleaned,
        spokenReply: cleaned,
        languageCode: m.meta?.languageCode || null,
        languageTag: m.meta?.languageTag || null,
        file: m.meta?.attachment?.name ?? null,
        isComplete: Boolean(m.meta?.isComplete || m.meta?.assessmentComplete),
        meta: m.meta || null,
      };
    });

  const open = async (id) => {
    stopAllVoiceActivity({ disableMode: true });
    setHistory(null); setError(''); setQuestion(null); setSelectedChips([]);
    try {
      const enc = await api.getEncounter(id);
      const list = toMessages(enc);
      setMessages(list);
      const lastBot = [...list].reverse().find((m) => m.role === 'assistant');
      if (lastBot && !lastBot.isComplete) {
        setQuestion(lastBot.meta?.interactiveQuestions?.[0] ?? lastBot.meta?.interactiveQuestion ?? null);
      }
      remember(id);
    } catch { remember(null); setMessages([]); }
  };
  useEffect(() => { if (encounterId && messages.length === 0) open(encounterId); /* eslint-disable-next-line */ }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy, question, liveTranscript, voicePhase]);

  const newChat = () => {
    stopAllVoiceActivity({ disableMode: true });
    remember(null); setMessages([]); setQuestion(null); setSelectedChips([]); setFile(null); setInput(''); setError(''); setHistory(null);
  };
  const showHistory = async () => { setHistory([]); try { setHistory((await api.listEncounters())?.encounters ?? []); } catch { setHistory([]); } };
  const push = (m) => setMessages((prev) => [...prev, m]);

  const sendFeedback = async (msgId, rating) => {
    if (!msgId || feedbackByMsg[msgId] === rating) return;
    setFeedbackByMsg((prev) => ({ ...prev, [msgId]: rating }));
    try {
      await api.submitChatFeedback({ messageId: msgId, encounterId, rating });
    } catch { /* non-blocking feedback */ }
  };

  const speakBotTurn = ({ msgId, spokenText, langCode, langTag, resumeAfter = false }) => {
    const cleanSpoken = String(spokenText || '').trim();
    if (!cleanSpoken) {
      if (resumeAfter && voiceModeRef.current) startVoiceListen();
      else setVoicePhase('idle');
      return;
    }
    voiceAlertService.stopListening();
    setVoicePhase('speaking');
    setSpeakingMsgId(msgId || null);
    voiceAlertService.speak(cleanSpoken, {
      lang: langCode || detectedLangRef.current?.code || 'en',
      languageTag: langTag || detectedLangRef.current?.tag || 'en-IN',
      rate: 0.96,
      onEnd: () => {
        setSpeakingMsgId(null);
        if (resumeAfter && voiceModeRef.current) {
          setVoicePhase('listening');
          clearVoiceTimers();
          resumeTimerRef.current = setTimeout(() => {
            if (voiceModeRef.current) startVoiceListen();
          }, 260);
        } else {
          setVoicePhase('idle');
        }
      },
    });
  };

  const startVoiceListen = () => {
    clearVoiceTimers();
    if (!voiceAlertService.isSpeechRecognitionSupported()) {
      setError('Microphone speech recognition is not supported on this device.');
      voiceModeRef.current = false;
      setVoiceMode(false);
      setVoicePhase('idle');
      return;
    }
    try { abortRef.current?.abort(); } catch { }
    abortRef.current = null;
    voiceAlertService.stopSpeaking();
    setSpeakingMsgId(null);
    setError('');
    setLiveTranscript('');
    setVoicePhase('listening');

    const pref = voiceLangPrefRef.current;
    const listenMeta = pref !== 'auto'
      ? voiceAlertService.getLanguageMeta(pref)
      : voiceAlertService.getLanguageMeta(detectedLangRef.current?.code || voiceAlertService.getLanguage());

    voiceAlertService.startDictation({
      lang: pref === 'auto' ? 'auto' : listenMeta.code,
      languageTag: pref === 'auto' ? 'auto' : listenMeta.tag,
      timeoutSeconds: 15,
      onPartial: (txt) => setLiveTranscript(txt),
      onResult: (transcript, recognizedTag) => {
        silenceCountRef.current = 0;
        setLiveTranscript('');
        const cleanedSpeech = String(transcript || '').trim();
        const meaningful = cleanedSpeech.replace(/[\s\p{P}\p{S}]/gu, '');
        const nowMs = Date.now();
        if (cleanedSpeech && meaningful.length >= 2) {
          if (cleanedSpeech.toLowerCase() === lastSubmittedRef.current.text && (nowMs - lastSubmittedRef.current.at) < 1600) {
            setVoicePhase('idle');
            return;
          }
          sendRef.current?.(cleanedSpeech, { fromVoice: true, recognizedTag });
        } else {
          const promptMsg = 'I did not hear that clearly. Please repeat what you would like help with.';
          setError(promptMsg);
          if (voiceModeRef.current) {
            speakBotTurn({
              spokenText: promptMsg,
              langCode: detectedLangRef.current?.code || 'en',
              langTag: detectedLangRef.current?.tag || 'en-IN',
              resumeAfter: true,
            });
          } else {
            setVoicePhase('idle');
          }
        }
      },
      onError: (err) => {
        setLiveTranscript('');
        if (err?.code === 'permission_denied') {
          setError('Microphone permission is required for live voice conversation.');
          voiceModeRef.current = false;
          setVoiceMode(false);
          setVoicePhase('idle');
          return;
        }
        if (err?.code === 'backgrounded') {
          voiceModeRef.current = false;
          setVoiceMode(false);
          setVoicePhase('idle');
          return;
        }
        if ((err?.code === 'no_speech' || err?.code === 'no_match') && voiceModeRef.current) {
          silenceCountRef.current += 1;
          if (silenceCountRef.current === 2) {
            const repeatText = "I didn't catch that clearly. Please speak again whenever you're ready.";
            setError(repeatText);
            speakBotTurn({
              spokenText: repeatText,
              langCode: detectedLangRef.current?.code || 'en',
              langTag: detectedLangRef.current?.tag || 'en-IN',
              resumeAfter: true,
            });
            return;
          }
          if (silenceCountRef.current <= 5) {
            clearVoiceTimers();
            resumeTimerRef.current = setTimeout(() => {
              if (voiceModeRef.current) startVoiceListen();
            }, 350);
            return;
          }
          setVoicePhase('idle');
          return;
        }
        if (err?.code === 'no_speech' || err?.code === 'no_match' || err?.code === 'audio_error') {
          setError("I couldn't catch that clearly. Please tap the mic and speak again.");
          setVoicePhase('idle');
          return;
        }
        if (err?.message) setError(err.message);
        setVoicePhase('idle');
      },
    });
  };

  const toggleLiveVoice = () => {
    if (voiceMode) {
      stopAllVoiceActivity({ disableMode: true });
      return;
    }
    voiceModeRef.current = true;
    setVoiceMode(true);
    silenceCountRef.current = 0;
    startVoiceListen();
  };

    const interruptAndListen = ({ preserveLive = true } = {}) => {
      if (voicePhase === 'listening') {
        voiceAlertService.stopListening();
        setVoicePhase('idle');
        setLiveTranscript('');
        return;
      }
        if (preserveLive && !voiceModeRef.current) {
          voiceModeRef.current = true;
          setVoiceMode(true);
        }
        silenceCountRef.current = 0;
        startVoiceListen();
      };

      const handleComposerMic = () => {
        // Composer mic preserves Live On state if active, otherwise runs a clean single voice turn
        interruptAndListen({ preserveLive: false });
      };

      const send = async (custom, { fromVoice = false, recognizedTag = null } = {}) => {
        const text = (custom ?? input).trim();
        if (!text && !file) return;
        const norm = text.toLowerCase();
        const nowMs = Date.now();
        if (busy && norm && norm === lastSubmittedRef.current.text && (nowMs - lastSubmittedRef.current.at) < 2000) {
          return;
        }
        if (busy) {
          // Allow interrupting an in-flight response cleanly when user submits new speech/text
          try { abortRef.current?.abort(); } catch { }
        }
        clearVoiceTimers();
        voiceAlertService.stopListening();
        voiceAlertService.stopSpeaking();
        lastSubmittedRef.current = { text: norm, at: nowMs };
        setSpeakingMsgId(null);
        setLiveTranscript('');
        setError(''); setQuestion(null); setSelectedChips([]);
        const sharing = file;
        push({ id: `u-${nowMs}`, role: 'user', text: text || 'Please explain this file.', file: sharing?.name ?? null });
        setInput(''); setFile(null); setBusy(true); setProgress('');
        if (fromVoice || voiceModeRef.current) setVoicePhase('thinking');

        const controller = new AbortController();
        abortRef.current = controller;
        const prefLang = voiceLangPrefRef.current !== 'auto'
          ? voiceLangPrefRef.current
          : (recognizedTag && recognizedTag !== 'auto' ? recognizedTag.split(/[-_]/)[0] : null);

        try {
          if (sharing) {
            const res = await api.chatAttachment(sharing, text, encounterId);
            if (res?.encounterId) remember(res.encounterId);
            const cleanReply = cleanDisplayText(res?.content ?? '');
            const botMsg = { id: res?.messageId ?? `b-${Date.now()}`, role: 'assistant', text: cleanReply, spokenReply: cleanReply };
            push(botMsg);
            if (voiceModeRef.current || fromVoice) {
              speakBotTurn({ msgId: botMsg.id, spokenText: cleanReply, resumeAfter: voiceModeRef.current });
            } else {
              setVoicePhase('idle');
            }
          } else {
            await new Promise((resolve) => {
              api.chatTriageStream({
                message: text,
                encounterId,
                language: prefLang,
                voiceMode: Boolean(fromVoice || voiceModeRef.current),
                signal: controller.signal,
                onProgress: (m) => setProgress(String(m || '')),
                onComplete: (data) => {
                  if (controller.signal.aborted) { resolve(); return; }
                  if (data?.encounterId) remember(data.encounterId);
                  const nextLang = {
                    code: data?.languageCode || 'en',
                    tag: data?.languageTag || 'en-IN',
                    name: data?.languageName || data?.languageCode || 'English',
                  };
                  setDetectedLang(nextLang);

                  const contentText = cleanDisplayText(data?.content ?? data?.message ?? '');
                  const spokenBase = cleanDisplayText(data?.spokenReply || '') || contentText;
                  const nextQuestion = data?.interactiveQuestions?.[0] ?? data?.interactiveQuestion ?? null;
                  const botMsgId = data?.messageId ?? `b-${Date.now()}`;
                  push({
                    id: botMsgId,
                    role: 'assistant',
                    text: contentText,
                    spokenReply: spokenBase,
                    languageCode: nextLang.code,
                    languageTag: nextLang.tag,
                    risk: data?.riskLevel,
                    isComplete: Boolean(data?.isComplete),
                  });
                  setQuestion(nextQuestion);

                  if (fromVoice || voiceModeRef.current) {
                    // Speak equivalent complete reply + follow-up question cleanly
                    let toSpeak = spokenBase;
                      const qText = String(nextQuestion?.question || nextQuestion?.title || '').trim();
                      const normSpoken = toSpeak.toLowerCase().replace(/[^a-z0-9\u0900-\u0DFF]+/g, ' ');
                      const normQ = qText.toLowerCase().replace(/[^a-z0-9\u0900-\u0DFF]+/g, ' ').trim();
                      const alreadyAsked = normQ && (normSpoken.includes(normQ.slice(0, Math.min(24, normQ.length))) || toSpeak.includes('?'));
                      if (qText && !alreadyAsked) {
                        toSpeak = `${toSpeak} ${qText}`.trim();
                      }
                      speakBotTurn({
                        msgId: botMsgId,
                        spokenText: toSpeak,
                        langCode: nextLang.code,
                        langTag: nextLang.tag,
                        resumeAfter: voiceModeRef.current,
                      });
                    } else {
                      setVoicePhase('idle');
                    }
                    resolve();
                  },
                  onError: (e) => {
                    if (e?.name !== 'AbortError') {
                      setError(e?.message || 'Network or assistant error. Please try again.');
                    }
                    setVoicePhase('idle');
                    resolve();
                  },
          });
            });
          }
        } catch (err) {
          if (err?.name !== 'AbortError') {
            setError(err?.message || 'MediBot could not answer. Please try again.');
          }
          setVoicePhase('idle');
        } finally {
          if (abortRef.current === controller) abortRef.current = null;
          setBusy(false); setProgress('');
        }
      };
      sendRef.current = send;

      const attach = async () => {
        try { const picked = await pickMedia('file'); if (picked) setFile(picked); } catch (err) { setError(err?.message || 'Could not open the file.'); }
      };

      const last = messages[messages.length - 1];
      const showFollowUps = !busy && !question && last?.role === 'assistant';

      return (
        <div className="flex flex-col select-none text-charcoal bg-appBg px-4 pt-2 pb-24" style={{ height: 'calc(100vh - 128px)', minHeight: 420 }}>
          {/* Header with Live Voice mode toggle + History + New chat */}
          <div className="flex items-center justify-between shrink-0 pb-2 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm font-bold text-neutral-900">Dr. MediBot</h2>
              {detectedLang?.code && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-neutral-700 truncate">
                  {VOICE_LANGUAGES.find((l) => l.code === detectedLang.code)?.nativeLabel || detectedLang.name}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleLiveVoice}
                aria-label={voiceMode ? 'Stop live voice' : 'Start live voice conversation'}
                className={`h-9 px-3 rounded-full text-[11px] font-bold flex items-center gap-1 cursor-pointer border transition ${voiceMode ? 'bg-rose-600 border-rose-600 text-white shadow-xs' : 'bg-white border-slate-200 text-neutral-800'}`}
              >
                <span className="material-symbols-outlined text-[16px]">{voiceMode ? 'graphic_eq' : 'mic'}</span>
                <span>{voiceMode ? 'Live On' : 'Voice'}</span>
              </button>
              <button type="button" onClick={showHistory} aria-label="Earlier chats" className="w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">history</span>
              </button>
              <button type="button" onClick={newChat} aria-label="New chat" className="w-9 h-9 rounded-full bg-[#97E432] text-neutral-950 flex items-center justify-center shadow-xs cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">edit_square</span>
              </button>
            </div>
          </div>

          {(voiceMode || voicePhase !== 'idle' || liveTranscript) && (
            <div className="shrink-0 mb-2 rounded-2xl border border-lime-300 bg-lime-50/90 px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${voicePhase === 'listening' ? 'bg-rose-500 animate-ping' : voicePhase === 'speaking' ? 'bg-emerald-600 animate-pulse' : voicePhase === 'thinking' ? 'bg-amber-500 animate-pulse' : 'bg-lime-600'}`} />
                  <span className="text-[11px] font-bold text-neutral-900 truncate">
                    {voicePhase === 'listening' ? 'Listening… speak naturally'
                      : voicePhase === 'thinking' ? 'Understanding & preparing reply…'
                        : voicePhase === 'speaking' ? 'MediBot speaking… (tap Interrupt to reply)'
                          : 'Live voice ready'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {voicePhase === 'speaking' || voicePhase === 'thinking' ? (
                    <button type="button" onClick={interruptAndListen} className="px-2.5 py-1 rounded-full bg-neutral-900 text-white text-[10px] font-bold cursor-pointer">
                      Interrupt
                    </button>
                  ) : voicePhase === 'idle' ? (
                    <button type="button" onClick={startVoiceListen} className="px-2.5 py-1 rounded-full bg-[#97E432] text-neutral-950 text-[10px] font-bold cursor-pointer">
                      Speak
                    </button>
                  ) : null}
                  <button type="button" onClick={() => stopAllVoiceActivity({ disableMode: true })} className="px-2 py-1 rounded-full bg-white border border-slate-300 text-neutral-700 text-[10px] font-bold cursor-pointer">
                    Stop
                  </button>
                </div>
              </div>
              {liveTranscript && <p className="text-[11px] text-neutral-700 italic">“{liveTranscript}”</p>}
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                {[{ code: 'auto', nativeLabel: 'Auto' }, ...VOICE_LANGUAGES].map((l) => (
                  <button
                    key={l.code}
                    type="button"
                    onClick={() => {
                      setVoiceLangPref(l.code);
                      if (l.code !== 'auto') {
                        const meta = voiceAlertService.getLanguageMeta(l.code);
                        setDetectedLang({ code: meta.code, tag: meta.tag, name: meta.label });
                      }
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap cursor-pointer border ${voiceLangPref === l.code ? 'bg-neutral-900 border-neutral-900 text-white' : 'bg-white border-slate-200 text-neutral-700'}`}
                  >
                    {l.nativeLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
            {messages.length === 0 && !busy ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-2 pb-6">
                <div className="w-12 h-12 rounded-2xl bg-[#97E432] flex items-center justify-center mb-3"><span className="material-symbols-outlined text-[26px] text-neutral-950">smart_toy</span></div>
                <p className="text-sm font-bold text-neutral-900">How can I help you today?</p>
                <p className="text-[11px] text-neutral-500 mt-1 mb-4 max-w-[260px] leading-snug">Ask about your health or medicines, or share a photo or file.</p>
                <div className="w-full space-y-1.5">
                  {START.map((s) => <button key={s} type="button" onClick={() => send(s)} className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-neutral-800 cursor-pointer">{s}</button>)}
                </div>
              </div>
            ) : (
              <div className="space-y-4 pb-2">
                {messages.map((m) => {
                  if (m.role === 'user') {
                    return (
                      <div key={m.id} className="flex justify-end">
                        <div className="max-w-[82%] rounded-2xl rounded-br-md bg-neutral-200/70 px-3.5 py-2 text-xs text-neutral-900 leading-relaxed">
                          {m.file && <p className="text-[10px] font-bold text-neutral-500 mb-0.5 flex items-center gap-1"><span className="material-symbols-outlined text-[13px]">attach_file</span>{m.file}</p>}
                          <Words text={m.text} />
                        </div>
                      </div>
                    );
                  }

                  // Assistant message
                  const parsed = parseClinicalConsultationMessage(m.text);
                  const hasSections = Object.keys(parsed.sections).length > 0;

                  return (
                    <div key={m.id} className={`text-xs text-neutral-800 leading-relaxed space-y-2 ${m.risk === 'high' || m.risk === 'emergency' ? 'border-l-4 border-red-400 pl-3' : ''}`}>
                      {hasSections ? (
                        <div className="space-y-2">
                          {parsed.introText && (
                            <div className="text-xs text-neutral-800 leading-relaxed mb-2">
                              <Words text={parsed.introText} />
                            </div>
                          )}

                          {parsed.sections.clinicalImpression && (
                            <CollapsibleCard
                              title="Clinical Impression & Differentials"
                              icon="stethoscope"
                              badgeText="Impression"
                              badgeBg="bg-blue-100"
                              badgeTextCol="text-blue-900"
                              borderCol="border-blue-200"
                              headerBg="bg-blue-50/70"
                              defaultOpen={true}
                            >
                              <Words text={parsed.sections.clinicalImpression} />
                            </CollapsibleCard>
                          )}

                          {parsed.sections.atHomeCare && (
                            <CollapsibleCard
                              title="Practical At-Home Care & Supportive Relief"
                              icon="healing"
                              badgeText="Self-Care"
                              badgeBg="bg-teal-100"
                              badgeTextCol="text-teal-900"
                              borderCol="border-teal-200"
                              headerBg="bg-teal-50/70"
                              defaultOpen={false}
                            >
                              <Words text={parsed.sections.atHomeCare} />
                            </CollapsibleCard>
                          )}

                          {parsed.sections.redFlags && (
                            <CollapsibleCard
                              title="Red Flag Warning Signs"
                              icon="warning"
                              badgeText="Emergency Warning"
                              badgeBg="bg-red-100"
                              badgeTextCol="text-red-900"
                              borderCol="border-red-200"
                              headerBg="bg-red-50/70"
                              defaultOpen={false}
                            >
                              <div className="text-red-900 font-medium">
                                <Words text={parsed.sections.redFlags} />
                              </div>
                            </CollapsibleCard>
                          )}

                          {parsed.sections.nextSteps && (
                            <CollapsibleCard
                              title="Recommended Next Clinical Steps"
                              icon="checklist"
                              badgeText="Next Action"
                              badgeBg="bg-indigo-100"
                              badgeTextCol="text-indigo-900"
                              borderCol="border-indigo-200"
                              headerBg="bg-indigo-50/70"
                              defaultOpen={false}
                            >
                              <Words text={parsed.sections.nextSteps} />
                            </CollapsibleCard>
                          )}

                          {parsed.sections.medicationGuidance && (
                            <CollapsibleCard
                              title="Validated Medication Guidance (CDSCO List O & Jan Aushadhi)"
                              icon="medication"
                              badgeText="Formulary Approved"
                              badgeBg="bg-emerald-100"
                              badgeTextCol="text-emerald-900"
                              borderCol="border-emerald-200"
                              headerBg="bg-emerald-50/70"
                              defaultOpen={false}
                            >
                              <Words text={parsed.sections.medicationGuidance} />
                            </CollapsibleCard>
                          )}

                          {parsed.sections.physicianDossier && (
                            <CollapsibleCard
                              title="Physician Clinical Dossier (Prescription Required)"
                              icon="clinical_notes"
                              badgeText="Schedule H / Rx"
                              badgeBg="bg-amber-100"
                              badgeTextCol="text-amber-900"
                              borderCol="border-amber-200"
                              headerBg="bg-amber-50/70"
                              defaultOpen={false}
                            >
                              <Words text={parsed.sections.physicianDossier} />
                            </CollapsibleCard>
                          )}

                          <div className="flex items-center gap-2 pt-1">
                            <span className="text-[10px] text-neutral-400">Helpful?</span>
                            <button
                              type="button"
                              onClick={() => sendFeedback(m.id, 'thumbs_up')}
                              aria-label="Helpful"
                              className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${feedbackByMsg[m.id] === 'thumbs_up' ? 'bg-emerald-100 border-emerald-400 text-emerald-900 font-bold' : 'bg-white border-slate-200 text-neutral-600'}`}
                            >
                              👍
                            </button>
                            <button
                              type="button"
                              onClick={() => sendFeedback(m.id, 'thumbs_down')}
                              aria-label="Needs improvement"
                              className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${feedbackByMsg[m.id] === 'thumbs_down' ? 'bg-red-100 border-red-400 text-red-900 font-bold' : 'bg-white border-slate-200 text-neutral-600'}`}
                            >
                              👎
                            </button>
                            <button
                              type="button"
                              onClick={() => (speakingMsgId === m.id ? stopAllVoiceActivity() : speakBotTurn({ msgId: m.id, spokenText: cleanDisplayText(m.text), langCode: m.languageCode, langTag: m.languageTag, resumeAfter: voiceModeRef.current }))}
                              aria-label={speakingMsgId === m.id ? 'Stop voice' : 'Listen'}
                              className="ml-auto px-2 py-0.5 rounded-full border bg-white border-slate-200 text-neutral-700 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[13px]">{speakingMsgId === m.id ? 'stop_circle' : 'volume_up'}</span>
                              <span>{speakingMsgId === m.id ? 'Stop' : 'Listen'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <Words text={m.text} />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => (speakingMsgId === m.id ? stopAllVoiceActivity() : speakBotTurn({ msgId: m.id, spokenText: cleanDisplayText(m.text), langCode: m.languageCode, langTag: m.languageTag, resumeAfter: voiceModeRef.current }))}
                              aria-label={speakingMsgId === m.id ? 'Stop voice' : 'Listen'}
                              className="px-2 py-0.5 rounded-full border bg-white border-slate-200 text-neutral-600 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[13px]">{speakingMsgId === m.id ? 'stop_circle' : 'volume_up'}</span>
                              <span>{speakingMsgId === m.id ? 'Stop' : 'Listen'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {busy && <p className="text-[11px] text-neutral-400 animate-pulse">{progress || 'Thinking…'}</p>}

                {/* the question MediBot asked back, as buttons */}
                {question && !busy && (() => {
                  const isMulti = Boolean(question.allow_multiple || question.type === 'multi_choice' || question.question_type === 'multi_choice');
                  const opts = question.options ?? [];
                  return (
                    <div className="space-y-1.5">
                      <p className="text-xs font-bold text-neutral-900">{question.question || question.title}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {opts.map((o) => {
                          const label = String(o);
                          const active = isMulti && selectedChips.includes(label);
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => {
                                if (!isMulti) {
                                  send(label);
                                  return;
                                }
                                if (/^none\b/i.test(label)) {
                                  send(label);
                                  return;
                                }
                                setSelectedChips((prev) => (prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]));
                              }}
                              className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold cursor-pointer ${active ? 'bg-[#97E432] border-[#7cc81f] text-neutral-950' : 'bg-white border-slate-300 text-neutral-800'}`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                      {isMulti && selectedChips.length > 0 && (
                        <button
                          type="button"
                          onClick={() => send(selectedChips.join(', '))}
                          className="px-4 py-1.5 rounded-full bg-neutral-900 text-white text-xs font-bold cursor-pointer"
                        >
                          Continue ({selectedChips.length})
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* what to ask next */}
                {showFollowUps && (
                  <div className="space-y-1.5 pt-1">
                    {FOLLOW_UPS.map((f) => (
                      <button key={f} type="button" onClick={() => send(f)} className="w-full flex items-center justify-between text-left px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs text-neutral-700 cursor-pointer">
                        <span>{f}</span><span className="text-neutral-300">›</span>
                      </button>
                    ))}
                  </div>
                )}
                {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}
                <div ref={bottom} />
              </div>
            )}
          </div>

          {/* One rounded box: share a file, write, send */}
          <div className="shrink-0 pt-2">
            {file && (
              <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl px-3 py-1.5 mb-1.5">
                <span className="text-[11px] font-semibold text-neutral-800 truncate flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">attach_file</span>{file.name}</span>
                <button type="button" onClick={() => setFile(null)} className="text-neutral-400 text-xs cursor-pointer">✕</button>
              </div>
            )}
            <div className="flex items-end gap-1.5 bg-white border border-slate-300 rounded-3xl pl-1.5 pr-1.5 py-1.5 shadow-sm focus-within:border-[#7cc81f]">
              <button type="button" onClick={attach} aria-label="Share a file" className="w-9 h-9 rounded-full text-slate-500 flex items-center justify-center shrink-0 cursor-pointer">
                <span className="material-symbols-outlined text-[22px]">add_circle</span>
              </button>
              <textarea
                rows={1}
                value={input}
                onChange={(e) => {
                  if (voicePhase === 'speaking') voiceAlertService.stopSpeaking();
                  setInput(e.target.value);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder={voicePhase === 'listening' ? 'Listening to your voice…' : file ? 'Ask about this file' : 'Ask or speak to MediBot'}
                className="flex-1 min-w-0 py-2 text-xs text-neutral-900 bg-transparent focus:outline-none resize-none max-h-24"
              />
              <button
                type="button"
                onClick={handleComposerMic}
                aria-label={voicePhase === 'listening' ? 'Stop listening' : 'Speak with microphone'}
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition ${voicePhase === 'listening' ? 'bg-rose-600 text-white animate-pulse' : voicePhase === 'speaking' ? 'bg-neutral-900 text-white' : 'bg-slate-100 text-neutral-700'}`}
              >
                <span className="material-symbols-outlined text-[19px]">{voicePhase === 'listening' ? 'stop' : voicePhase === 'speaking' ? 'record_voice_over' : 'mic'}</span>
              </button>
              <button type="button" onClick={() => send()} disabled={busy || (!input.trim() && !file)} aria-label="Send" className="w-9 h-9 rounded-full bg-[#97E432] text-neutral-950 flex items-center justify-center shrink-0 disabled:opacity-35 cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">arrow_upward</span>
              </button>
            </div>
            <p className="text-[9px] text-neutral-400 text-center mt-1.5">MediBot does not replace your doctor. <button type="button" onClick={openSosModal} className="font-bold text-red-600 cursor-pointer">Emergency? Tap SOS</button></p>
          </div>

          {history && (
            <div className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center" onClick={() => setHistory(null)}>
              <div className="bg-white w-full max-w-md rounded-t-3xl p-4 max-h-[75vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between pb-2.5 border-b border-neutral-100">
                  <h3 className="text-sm font-bold text-neutral-900">Your chats</h3>
                  <button type="button" onClick={() => setHistory(null)} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 cursor-pointer">✕</button>
                </div>
                <div className="overflow-y-auto py-2 space-y-1.5">
                  {history.length === 0 && <p className="text-xs text-neutral-500 text-center py-6">No earlier chats yet.</p>}
                  {history.map((h) => (
                    <button key={h.id} type="button" onClick={() => open(h.id)} className={`w-full text-left rounded-xl border px-3 py-2.5 cursor-pointer ${h.id === encounterId ? 'bg-lime-50 border-lime-300' : 'bg-neutral-50 border-neutral-100'}`}>
                      <p className="text-xs font-bold text-neutral-900 truncate">{h.summary || h.symptomState?.primarySymptom || (h.intent ? String(h.intent).replace(/_/g, ' ') : 'Chat')}</p>
                      <p className="text-[10px] text-neutral-500">{dayName(h.startedAt ?? h.createdAt)} · {hour(h.startedAt ?? h.createdAt)}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      );
    }
