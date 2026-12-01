/**
 * FitSure AI Voice Alert & Speech Assistant Service
 * Provides clear, gentle voice notifications & two-way voice control in the user's easy language:
 * 1. Earcon audio chimes (Web Audio API)
 * 2. Native Android/iOS TextToSpeech bridge (with browser SpeechSynthesis fallback)
 * 3. Easy multi-language medicine, alert, and emergency announcements
 * 4. Voice command recognition (Taken / Snooze / Skip / SOS / Read)
 */
import { isNative, toNative } from '../native/nativeBridge';

const LANG_KEY = 'fitsure:voice_language';
const ENABLED_KEY = 'fitsure:voice_alerts_enabled';

export const VOICE_LANGUAGES = [
  { code: 'en', tag: 'en-IN', label: 'English (Easy)', nativeLabel: 'English' },
  { code: 'hi', tag: 'hi-IN', label: 'Hindi', nativeLabel: 'हिंदी' },
  { code: 'ta', tag: 'ta-IN', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'te', tag: 'te-IN', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'kn', tag: 'kn-IN', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'ml', tag: 'ml-IN', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'mr', tag: 'mr-IN', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'bn', tag: 'bn-IN', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'gu', tag: 'gu-IN', label: 'Gujarati', nativeLabel: 'ગુજરાતી' },
];

const LANG_MAP = Object.fromEntries(VOICE_LANGUAGES.map((l) => [l.code, l]));

const TEMPLATES = {
  en: {
    medicine: (name, note) => `FitSure reminder. Time to take this medicine: ${name}. ${note || 'Please take it with water.'}`,
    emergency: (title, body) => `Urgent FitSure alert. ${title}. ${body || 'Please check your emergency screen or call for help.'}`,
    general: (title, body) => `FitSure update. ${title}. ${body || ''}`,
    takenConfirm: (name) => `Great! Marked ${name} as taken.`,
    snoozeConfirm: () => 'Okay, I will remind you again in 15 minutes.',
    skipConfirm: () => 'Okay, marked as skipped for today.',
    sosConfirm: () => 'Opening FitSure emergency help and calling your care team now.',
    allCaughtUp: () => 'You are all caught up. No pending alerts right now.',
  },
  hi: {
    medicine: (name, note) => `फिटश्योर याद दिला रहा है। अब यह दवा लेने का समय है: ${name}। ${note || 'कृपया पानी के साथ लें।'}`,
    emergency: (title, body) => `फिटश्योर ज़रूरी अलर्ट। ${title}। ${body || 'कृपया तुरंत मदद के लिए एस ओ एस देखें।'}`,
    general: (title, body) => `फिटश्योर सूचना। ${title}। ${body || ''}`,
    takenConfirm: (name) => `बहुत अच्छे! ${name} ली गई के रूप में दर्ज कर दिया है।`,
    snoozeConfirm: () => 'ठीक है, मैं 15 मिनट बाद फिर याद दिलाऊँगा।',
    skipConfirm: () => 'ठीक है, आज के लिए छोड़ दिया गया है।',
    sosConfirm: () => 'आपातकालीन मदद और देखभाल टीम को कॉल खोल रहा हूँ।',
    allCaughtUp: () => 'कोई नई सूचना बाकी नहीं है। सब कुछ अद्यतन है।',
  },
  ta: {
    medicine: (name, note) => `ஃபிட்ஷ்யூர் நினைவூட்டல். இந்த மருந்தை எடுத்துக்கொள்ள வேண்டிய நேரம்: ${name}. ${note || 'தண்ணீருடன் எடுத்துக்கொள்ளுங்கள்.'}`,
    emergency: (title, body) => `ஃபிட்ஷ்யூர் அவசர எச்சரிக்கை. ${title}. ${body || 'உடனடியாக உதவிக்கு SOS ஐத் திறக்கவும்.'}`,
    general: (title, body) => `ஃபிட்ஷ்யூர் தகவல். ${title}. ${body || ''}`,
    takenConfirm: (name) => `நன்று! ${name} எடுத்துக்கொண்டதாக பதிவு செய்யப்பட்டது.`,
    snoozeConfirm: () => 'சரி, 15 நிமிடங்களில் மீண்டும் நினைவூட்டுகிறேன்.',
    skipConfirm: () => 'சரி, இன்று தவிர்க்கப்பட்டது.',
    sosConfirm: () => 'அவசர உதவி மற்றும் பராமரிப்பாளர் எச்சரிக்கை திறக்கப்படுகிறது.',
    allCaughtUp: () => 'தற்போது புதிய அறிவிப்புகள் எதுவும் இல்லை.',
  },
  te: {
    medicine: (name, note) => `ఫిట్‌ష్యూర్ గుర్తు చేస్తోంది. ఈ మందు వేసుకునే సమయం అయింది: ${name}. ${note || 'దయచేసి నీటితో తీసుకోండి.'}`,
    emergency: (title, body) => `ఫిట్‌ష్యూర్ అత్యవసర హెచ్చరిక. ${title}. ${body || 'వెంటనే సహాయం కోసం SOS తెరవండి.'}`,
    general: (title, body) => `ఫిట్‌ష్యూర్ సమాచారం. ${title}. ${body || ''}`,
    takenConfirm: (name) => `చాలా బాగుంది! ${name} తీసుకున్నట్లు నమోదు చేశాను.`,
    snoozeConfirm: () => 'సరే, 15 నిమిషాల్లో మళ్లీ గుర్తు చేస్తాను.',
    skipConfirm: () => 'సరే, ఈ రోజుకు దాటవేశాము.',
    sosConfirm: () => 'అత్యవసర సహాయం తెరుస్తున్నాము.',
    allCaughtUp: () => 'ప్రస్తుతం పెండింగ్‌లో అలర్ట్‌లు లేవు.',
  },
  kn: {
    medicine: (name, note) => `ಫಿಟ್‌ಶ್ಯೂರ್ ನೆನಪಿಸುತ್ತಿದೆ. ಈ ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳುವ ಸಮಯವಾಗಿದೆ: ${name}. ${note || 'ದಯವಿಟ್ಟು ನೀರಿನೊಂದಿಗೆ ತೆಗೆದುಕೊಳ್ಳಿ.'}`,
    emergency: (title, body) => `ಫಿಟ್‌ಶ್ಯೂರ್ ತುರ್ತು ಎಚ್ಚರಿಕೆ. ${title}. ${body || 'ದಯವಿಟ್ಟು ಸಹಾಯಕ್ಕಾಗಿ SOS ತೆರೆಯಿರಿ.'}`,
    general: (title, body) => `ಫಿಟ್‌ಶ್ಯೂರ್ ಮಾಹಿತಿ. ${title}. ${body || ''}`,
    takenConfirm: (name) => `ಶಭಾಷ್! ${name} ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ ಎಂದು ದಾಖಲಾಗಿದೆ.`,
    snoozeConfirm: () => 'ಸರಿ, 15 ನಿಮಿಷಗಳಲ್ಲಿ ಮತ್ತೆ ನೆನಪಿಸುತ್ತೇನೆ.',
    skipConfirm: () => 'ಸರಿ, ಇಂದಿಗೆ ಬಿಟ್ಟಿದ್ದೇವೆ.',
    sosConfirm: () => 'ತುರ್ತು ಸಹಾಯ ತೆರೆಯಲಾಗುತ್ತಿದೆ.',
    allCaughtUp: () => 'ಸದ್ಯಕ್ಕೆ ಯಾವುದೇ ಹೊಸ ಸೂಚನೆಗಳಿಲ್ಲ.',
  },
  ml: {
    medicine: (name, note) => `ഫിറ്റ്‌ഷുവർ ഓർമ്മിപ്പിക്കുന്നു. ഈ മരുന്ന് കഴിക്കാനുള്ള സമയമായി: ${name}. ${note || 'വെള്ളത്തോടൊപ്പം കഴിക്കുക.'}`,
    emergency: (title, body) => `ഫിറ്റ്‌ഷുവർ അടിയന്തര മുന്നറിയിപ്പ്. ${title}. ${body || 'സഹായത്തിനായി ഉടൻ SOS തുറക്കുക.'}`,
    general: (title, body) => `ഫിറ്റ്‌ഷുവർ അറിയിപ്പ്. ${title}. ${body || ''}`,
    takenConfirm: (name) => `നല്ലത്! ${name} കഴിച്ചതായി രേഖപ്പെടുത്തി.`,
    snoozeConfirm: () => 'ശരി, 15 മിനിറ്റിന് ശേഷം വീണ്ടും ഓർമ്മിപ്പിക്കാം.',
    skipConfirm: () => 'ശരി, ഇന്നത്തേക്ക് ഒഴിവാക്കി.',
    sosConfirm: () => 'അടിയന്തര സഹായം തുറക്കുന്നു.',
    allCaughtUp: () => 'പുതിയ അറിയിപ്പുകളൊന്നുമില്ല.',
  },
  mr: {
    medicine: (name, note) => `फिटश्यूर आठवण करत आहे. हे औषध घेण्याची वेळ झाली आहे: ${name}. ${note || 'कृपया पाण्यासोबत घ्या.'}`,
    emergency: (title, body) => `फिटश्यूर तातडीचा अलर्ट. ${title}. ${body || 'कृपया त्वरित मदतीसाठी SOS उघडा.'}`,
    general: (title, body) => `फिटश्यूर सूचना. ${title}. ${body || ''}`,
    takenConfirm: (name) => `छान! ${name} घेतल्याची नोंद झाली आहे.`,
    snoozeConfirm: () => 'ठीक आहे, १५ मिनिटांनी पुन्हा आठवण करून देतो.',
    skipConfirm: () => 'ठीक आहे, आजसाठी वगळले आहे.',
    sosConfirm: () => 'तातडीची मदत उघडत आहे.',
    allCaughtUp: () => 'सध्या कोणतीही नवीन सूचना नाही.',
  },
  bn: {
    medicine: (name, note) => `ফিটশিওর মনে করিয়ে দিচ্ছে। এই ওষুধ খাওয়ার সময় হয়েছে: ${name}। ${note || 'দয়া করে জল দিয়ে খেয়ে নিন।'}`,
    emergency: (title, body) => `ফিটশিওর জরুরি সতর্কতা। ${title}। ${body || 'অনুগ্রহ করে সাহায্যের জন্য SOS খুলুন।'}`,
    general: (title, body) => `ফিটশিওর আপডেট। ${title}। ${body || ''}`,
    takenConfirm: (name) => `দারুণ! ${name} খাওয়া হয়েছে বলে সেভ করা হলো।`,
    snoozeConfirm: () => 'ঠিক আছে, ১৫ মিনিট পর আবার মনে করিয়ে দেব।',
    skipConfirm: () => 'ঠিক আছে, আজকের জন্য বাদ দেওয়া হলো।',
    sosConfirm: () => 'জরুরি সাহায্য খোলা হচ্ছে।',
    allCaughtUp: () => 'এখন কোনো নতুন অ্যালার্ট বাকি নেই।',
  },
  gu: {
    medicine: (name, note) => `ફિટશ્યોર યાદ અપાવે છે. આ દવા લેવાનો સમય થઈ ગયો છે: ${name}. ${note || 'કૃપા કરીને પાણી સાથે લો.'}`,
    emergency: (title, body) => `ફિટશ્યોર તાત્કાલિક એલર્ટ. ${title}. ${body || 'મદદ માટે તરત SOS ખોલો.'}`,
    general: (title, body) => `ફિટશ્યોર માહિતી. ${title}. ${body || ''}`,
    takenConfirm: (name) => `સરસ! ${name} લીધેલી નોંધ થઈ ગઈ છે.`,
    snoozeConfirm: () => 'બરાબર, હું ૧૫ મિનિટ પછી ફરી યાદ અપાવીશ.',
    skipConfirm: () => 'બરાબર, આજ માટે છોડી દીધું છે.',
    sosConfirm: () => 'ઇમરજન્સી મદદ ખોલી રહ્યો છું.',
    allCaughtUp: () => 'હાલમાં કોઈ બાકી સૂચના નથી.',
  },
};

function stripEmojiAndTags(text = '') {
  return String(text || '')
    .replace(/MediBot\s*(?:Care)?[:\-]*/gi, 'FitSure ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreWebVoice(voice, meta) {
  const lang = String(voice?.lang || '').toLowerCase();
  const name = String(voice?.name || '').toLowerCase();
  const targetLang = meta.tag.toLowerCase();
  const baseCode = meta.code.toLowerCase();

  let score = 0;
  if (lang === targetLang) score += 60;
  else if (lang.startsWith(`${baseCode}-in`) || lang === baseCode) score += 45;
  else if (lang.startsWith(`${baseCode}-`)) score += 30;
  else if (/en-in/i.test(lang)) score += 10;
  else return -1;

  if (/natural|neural|wavenet|google|aria|neerja|prabhat|swara|madhur|shruti|pallavi|heera|ravi/i.test(name)) score += 40;
  if (/microsoft|online/i.test(name)) score += 18;
  if (voice.localService) score += 8;
  if (/espeak|festival|mbrola/i.test(name)) score -= 50;
  return score;
}

function pickBestWebVoice(voices = [], meta) {
  let best = null;
  let bestScore = -1;
  for (const voice of voices) {
    const s = scoreWebVoice(voice, meta);
    if (s > bestScore) {
      bestScore = s;
      best = voice;
    }
  }
  return best;
}

class VoiceAlertService {
  constructor() {
    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
    this.speechSynthesis = typeof window !== 'undefined' ? window.speechSynthesis : null;
    this.listenTimer = null;
    this.speakDelayTimer = null;
    this.announcedIds = new Set();
    if (this.speechSynthesis?.addEventListener) {
      this.speechSynthesis.addEventListener('voiceschanged', () => {
        try { this.speechSynthesis.getVoices?.(); } catch {}
      });
    }
  }

  getLanguage() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && LANG_MAP[saved]) return saved;
    } catch {}
    return 'en';
  }

  setLanguage(code) {
    const clean = LANG_MAP[code] ? code : 'en';
    const meta = this.getLanguageMeta(clean);
    try { localStorage.setItem(LANG_KEY, clean); } catch {}
    if (isNative) toNative('SAVE_VOICE_SETTINGS', { enabled: this.isVoiceEnabled(), languageTag: meta.tag });
    try { window.dispatchEvent(new CustomEvent('fitsure:voice-settings', { detail: { language: clean, enabled: this.isVoiceEnabled() } })); } catch {}
    return clean;
  }

  getLanguageMeta(code = this.getLanguage()) {
    return LANG_MAP[code] || LANG_MAP.en;
  }

  isVoiceEnabled() {
    try {
      const v = localStorage.getItem(ENABLED_KEY);
      return v === null ? true : v === 'true';
    } catch {
      return true;
    }
  }

  setVoiceEnabled(enabled) {
    const flag = Boolean(enabled);
    const meta = this.getLanguageMeta();
    try { localStorage.setItem(ENABLED_KEY, String(flag)); } catch {}
    if (isNative) toNative('SAVE_VOICE_SETTINGS', { enabled: flag, languageTag: meta.tag });
    if (!flag) this.stopSpeaking();
    try { window.dispatchEvent(new CustomEvent('fitsure:voice-settings', { detail: { language: this.getLanguage(), enabled: flag } })); } catch {}
    return flag;
  }

  getTemplate(code = this.getLanguage()) {
    return TEMPLATES[code] || TEMPLATES.en;
  }

  formatMedicinePrompt(medName, subtitle = '', code = this.getLanguage()) {
    const t = this.getTemplate(code);
    return t.medicine(stripEmojiAndTags(medName), stripEmojiAndTags(subtitle));
  }

  formatNotificationSpeech(notif, code = this.getLanguage()) {
    if (!notif) return '';
    const t = this.getTemplate(code);
    const title = stripEmojiAndTags(notif.title || '');
    const body = stripEmojiAndTags(notif.body || '');
    const isMedicine = notif.category === 'chrono_regimen'
      || notif.category === 'medication_reminder'
      || Boolean(notif.metadata?.medication);
    const isCritical = notif.priority === 'critical'
      || notif.category === 'emergency_protocol'
      || notif.category === 'safety_alert';

    if (isCritical) return t.emergency(title, body);
    if (isMedicine) {
      const med = notif.metadata?.medication
        ? `${notif.metadata.medication}${notif.metadata.dosage ? ` ${notif.metadata.dosage}` : ''}`
        : title.replace(/FitSure Reminder/i, '').replace(/Reminder|Time/gi, '').trim() || title;
      const instructions = notif.metadata?.instructions || body;
      return t.medicine(med, instructions);
    }
    return t.general(title, body);
  }

  // ── 1. Web Audio Earcons ──────────────────────────────────────────────────

  getAudioContext() {
    if (!this.audioCtx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  async playChime(type = 'medicine') {
    const ctx = this.getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (type === 'medicine') {
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0, now + idx * 0.14);
        gain.gain.linearRampToValueAtTime(0.22, now + idx * 0.14 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.45);
      });
    } else if (type === 'meal') {
      [440, 554.37, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0, now + idx * 0.12);
        gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.12 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.48);
      });
    } else if (type === 'emergency') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.linearRampToValueAtTime(587, now + 0.25);
      osc.frequency.linearRampToValueAtTime(880, now + 0.5);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.72);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.75);
    }
  }

  // ── 2. Text-to-Speech (Native Android TTS + Browser Web Speech) ───────────

  speak(text, { languageCode = this.getLanguage(), rate = 0.92, pitch = 1.0, delayMs = 0, onEnd = null } = {}) {
    const cleanText = stripEmojiAndTags(text);
    if (!cleanText) {
      onEnd?.();
      return;
    }
    if (this.speakDelayTimer) {
      clearTimeout(this.speakDelayTimer);
      this.speakDelayTimer = null;
    }
    const meta = this.getLanguageMeta(languageCode);

    const dispatchSpeech = () => {
      // On Pixel/Android native shell, speak via native Android TextToSpeech for crisp hardware audio
      if (isNative) {
        toNative('SPEAK_TEXT', { text: cleanText, languageTag: meta.tag, rate });
        if (onEnd) {
          const estimatedMs = Math.min(9500, Math.max(1800, cleanText.length * 65));
          setTimeout(() => onEnd(), estimatedMs);
        }
        return;
      }

      if (!this.speechSynthesis || typeof window === 'undefined') {
        onEnd?.();
        return;
      }

      try {
        this.speechSynthesis.cancel();
        const utterance = new window.SpeechSynthesisUtterance(cleanText);
        utterance.lang = meta.tag;
        utterance.rate = rate;
        utterance.pitch = pitch;
        utterance.volume = 1.0;

        const voices = this.speechSynthesis.getVoices?.() || [];
        const bestVoice = pickBestWebVoice(voices, meta);
        if (bestVoice) utterance.voice = bestVoice;

        if (onEnd) {
          utterance.onend = onEnd;
          utterance.onerror = onEnd;
        }
        this.speechSynthesis.speak(utterance);
      } catch (e) {
        console.warn('Speech synthesis failed:', e);
        onEnd?.();
      }
    };

    if (delayMs > 0) {
      this.speakDelayTimer = setTimeout(dispatchSpeech, delayMs);
    } else {
      dispatchSpeech();
    }
  }

  announceNotification(notif, { force = false, nativeAlreadyQueued = false } = {}) {
    if (!notif) return false;
    if (!force && !this.isVoiceEnabled()) return false;
    if (!force && notif.id && this.announcedIds.has(notif.id)) return false;
    if (notif.id) this.announcedIds.add(notif.id);

    const isCritical = notif.priority === 'critical' || notif.category === 'emergency_protocol';
    const isMedicine = notif.category === 'chrono_regimen' || notif.category === 'medication_reminder' || Boolean(notif.metadata?.medication);
    this.playChime(isCritical ? 'emergency' : isMedicine ? 'medicine' : 'meal');

    // Avoid duplicate QUEUE_FLUSH cutoffs when POP_NATIVE_NOTIFICATION already triggered native TTS.
    if (nativeAlreadyQueued && isNative) return true;

    const spoken = this.formatNotificationSpeech(notif);
    this.speak(spoken, { delayMs: 360 });
    return true;
  }

  stopSpeaking() {
    if (this.speakDelayTimer) {
      clearTimeout(this.speakDelayTimer);
      this.speakDelayTimer = null;
    }
    if (isNative) toNative('STOP_SPEAKING', {});
    if (this.speechSynthesis) {
      try { this.speechSynthesis.cancel(); } catch {}
    }
  }

  // ── 3. Voice Recognition & Command Listener (STT) ─────────────────────────

  isSpeechRecognitionSupported() {
    if (typeof window === 'undefined') return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  startListening({ onTranscript, onCommand, onTimeout, onError, timeoutSeconds = 8, languageCode = this.getLanguage() }) {
    if (!this.isSpeechRecognitionSupported()) {
      onError?.(new Error('Voice microphone is not supported in this view.'));
      return;
    }

    this.stopListening();

    try {
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = this.getLanguageMeta(languageCode).tag;

      this.isListening = true;

      this.listenTimer = setTimeout(() => {
        this.stopListening();
        onTimeout?.();
      }, timeoutSeconds * 1000);

      this.recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0].transcript;
        }
        const cleaned = transcript.trim().toLowerCase();
        onTranscript?.(cleaned);

        const command = this.parseCommand(cleaned);
        if (command) {
          this.stopListening();
          onCommand?.(command, cleaned);
        }
      };

      this.recognition.onerror = (err) => {
        onError?.(err);
      };

      this.recognition.onend = () => {
        this.isListening = false;
      };

      this.recognition.start();
    } catch (err) {
      onError?.(err);
    }
  }

  stopListening() {
    if (this.listenTimer) {
      clearTimeout(this.listenTimer);
      this.listenTimer = null;
    }
    if (this.recognition && this.isListening) {
      try { this.recognition.stop(); } catch {}
      this.recognition = null;
    }
    this.isListening = false;
  }

  parseCommand(text = '') {
    const t = String(text || '').toLowerCase().trim();
    if (/\b(taken|take|took|done|yes|already taken|had it|finished|marked|haan|ha|le li|kha li|eduthen|teesukunnanu)\b/i.test(t)) {
      return 'TAKE';
    }
    if (/\b(snooze|later|remind me later|10 minutes|15 minutes|wait|baad|later|appuram)\b/i.test(t)) {
      return 'SNOOZE';
    }
    if (/\b(skip|not today|skip it|cancel|stopped|chhodo)\b/i.test(t)) {
      return 'SKIP';
    }
    if (/\b(help|emergency|call guardian|doctor|sos|call family|chest pain|bachao|madad)\b/i.test(t)) {
      return 'SOS';
    }
    if (/\b(read|speak|tell me|alerts|notifications|what is due|kya lena|padho)\b/i.test(t)) {
      return 'READ';
    }
    return null;
  }
}

export const voiceAlertService = new VoiceAlertService();
export default voiceAlertService;
