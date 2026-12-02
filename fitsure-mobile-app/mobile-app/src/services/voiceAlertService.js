/**
 * FitSure AI Bilingual & Multi-Language Voice Alert & Speech Action Service
 * Combines 9-language Indian TTS + Native Android hardware TextToSpeech bridge +
 * bilingual English/Hindi two-way voice confirmation ("Taken" / "ले लिया" / "Not Taken").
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

const EXTRA_LANG_MAP = {
  pa: { code: 'pa', tag: 'pa-IN', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ' },
  ur: { code: 'ur', tag: 'ur-IN', label: 'Urdu', nativeLabel: 'اردو' },
  es: { code: 'es', tag: 'es-ES', label: 'Spanish', nativeLabel: 'Español' },
  fr: { code: 'fr', tag: 'fr-FR', label: 'French', nativeLabel: 'Français' },
  de: { code: 'de', tag: 'de-DE', label: 'German', nativeLabel: 'Deutsch' },
  pt: { code: 'pt', tag: 'pt-PT', label: 'Portuguese', nativeLabel: 'Português' },
  ar: { code: 'ar', tag: 'ar-SA', label: 'Arabic', nativeLabel: 'العربية' },
  ja: { code: 'ja', tag: 'ja-JP', label: 'Japanese', nativeLabel: '日本語' },
  ko: { code: 'ko', tag: 'ko-KR', label: 'Korean', nativeLabel: '한국어' },
  zh: { code: 'zh', tag: 'zh-CN', label: 'Chinese', nativeLabel: '中文' },
};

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

const SETTINGS_KEY = 'fitsure:voice_settings';
export const VOICE_SETTINGS_EVENT = 'fitsure:voice-settings-changed';

const DEFAULT_SETTINGS = {
  enabled: true,
  autoPlayOnPush: true,
  autoListen: true,
  language: 'en', // 'en' | 'hi'
};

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

  getSettings() {
    const fallbackLang = this.getLanguage();
    const fallbackEnabled = this.isVoiceEnabled();
    if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS, language: fallbackLang, enabled: fallbackEnabled };
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS, language: fallbackLang, enabled: fallbackEnabled };
      const parsed = JSON.parse(raw);
      const nextLang = parsed?.language && LANG_MAP[parsed.language] ? parsed.language : fallbackLang;
      return {
        ...DEFAULT_SETTINGS,
        enabled: fallbackEnabled,
        ...parsed,
        language: nextLang,
      };
    } catch {
      return { ...DEFAULT_SETTINGS, language: fallbackLang, enabled: fallbackEnabled };
    }
  }

  saveSettings(patch = {}) {
    const current = this.getSettings();
    const nextLangRaw = patch?.language ?? current.language;
    const nextLang = LANG_MAP[nextLangRaw] ? nextLangRaw : 'en';
    const next = {
      ...current,
      ...patch,
      language: nextLang,
    };
    const meta = this.getLanguageMeta(next.language);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
        window.localStorage.setItem(LANG_KEY, next.language);
        window.localStorage.setItem(ENABLED_KEY, String(Boolean(next.enabled)));
        if (isNative) toNative('SAVE_VOICE_SETTINGS', { enabled: Boolean(next.enabled), languageTag: meta.tag });
        if (!next.enabled) this.stopSpeaking();
        window.dispatchEvent(new CustomEvent(VOICE_SETTINGS_EVENT, { detail: next }));
        window.dispatchEvent(new CustomEvent('fitsure:voice-settings', { detail: { language: next.language, enabled: Boolean(next.enabled) } }));
      } catch {
        // ignore storage quota errors
      }
    }
    return next;
  }

  getLanguage() {
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.language && LANG_MAP[parsed.language]) return parsed.language;
      }
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && LANG_MAP[saved]) return saved;
    } catch {}
    return 'en';
  }

  setLanguage(code) {
    return this.saveSettings({ language: code }).language;
  }

  getLanguageMeta(code = this.getLanguage()) {
    const raw = String(code || 'en').trim().toLowerCase();
    const base = raw.split(/[-_]/)[0];
    return LANG_MAP[raw] || LANG_MAP[base] || EXTRA_LANG_MAP[base] || LANG_MAP.en;
  }

  isVoiceEnabled() {
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.enabled === 'boolean') return parsed.enabled;
      }
      const v = localStorage.getItem(ENABLED_KEY);
      return v === null ? true : v === 'true';
    } catch {
      return true;
    }
  }

  setVoiceEnabled(enabled) {
    return this.saveSettings({ enabled: Boolean(enabled) }).enabled;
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

  // ── 1. Web Audio Earcons (Zero asset dependency) ───────────────────────────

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

  // ── 2. Bilingual Prompt Builder & Speech Synthesis (Native + Browser TTS) ─

  buildPrompt({ type = 'medicine', title = '', subtitle = '', lang } = {}) {
    const activeLang = lang || this.getSettings().language;
    const cleanTitle = stripEmojiAndTags(
      String(title || '').replace(/^(?:Time for|Reminder \d+\/\d+: Take)\s+/i, '').trim()
    );
    const cleanSub = stripEmojiAndTags(subtitle || '');

    if (activeLang === 'hi') {
      if (type === 'meal') {
        return `भोजन का समय हो गया है: ${cleanTitle}। ${cleanSub || 'कृपया संतुलित भोजन और पानी लें'}। हो जाने पर 'हो गया' या 'Done' बोलें।`;
      }
      if (type === 'emergency') {
        return `आपातकालीन स्वास्थ्य चेतावनी: ${cleanTitle}। ${cleanSub || ''}। मदद के लिए 'मदद' बोलें या एस ओ एस बटन दबाएँ।`;
      }
      return `आपकी दवाई ${cleanTitle} लेने का समय हो गया है। ${cleanSub || 'कृपया पानी के साथ लें'}। दवाई लेने के बाद 'ले लिया' या 'Taken' बोलें, या 'Snooze' बोलें।`;
    }
    if (TEMPLATES[activeLang] && activeLang !== 'en') {
      const t = TEMPLATES[activeLang];
      if (type === 'emergency') return t.emergency(cleanTitle, cleanSub);
      if (type === 'meal') return t.general(cleanTitle, cleanSub);
      return t.medicine(cleanTitle, cleanSub);
    }
    if (type === 'meal') {
      return `Time for your meal: ${cleanTitle}. ${cleanSub || 'Remember your water and balanced nutrition'}. Say 'Done' or 'Snooze'.`;
    }
    if (type === 'emergency') {
      return `Emergency alert: ${cleanTitle}. ${cleanSub || ''}. Say 'Help' or tap SOS to dispatch your guardian circle immediately.`;
    }
    return `Time for your ${cleanTitle}. ${cleanSub || 'Please take with water'}. Say 'Taken' to mark as taken, or say 'Snooze'.`;
  }

  buildReplySpeech(command, { title = '', lang } = {}) {
    const activeLang = lang || this.getSettings().language;
    const cleanTitle = stripEmojiAndTags(String(title || '').replace(/^Time for\s+/i, '').trim());

    if (activeLang === 'hi') {
      if (command === 'TAKE') return `धन्यवाद। ${cleanTitle} दर्ज कर लिया गया है।`;
      if (command === 'NOT_TAKEN') return `ठीक है, दवाई अभी नहीं ली गई है। मैं 15 मिनट बाद फिर याद दिलाऊँगी।`;
      if (command === 'SNOOZE') return `ठीक है, मैं 15 मिनट बाद फिर याद दिलाऊँगी।`;
      if (command === 'SKIP') return `दवाई आज के लिए छोड़ दी गई है।`;
      if (command === 'SOS') return `आपातकालीन सहायता सक्रिय। आपके अभिभावकों को तुरंत सूचित किया जा रहा है।`;
      return '';
    }
    if (TEMPLATES[activeLang] && activeLang !== 'en') {
      const t = TEMPLATES[activeLang];
      if (command === 'TAKE') return t.takenConfirm(cleanTitle);
      if (command === 'NOT_TAKEN' || command === 'SNOOZE') return t.snoozeConfirm();
      if (command === 'SKIP') return t.skipConfirm();
      if (command === 'SOS') return t.sosConfirm();
    }
    if (command === 'TAKE') return `Marked ${cleanTitle} as taken. Great job!`;
    if (command === 'NOT_TAKEN') return `Okay, not marked as taken. I will remind you again in 15 minutes.`;
    if (command === 'SNOOZE') return `Okay, I will remind you again in 15 minutes.`;
    if (command === 'SKIP') return `Dose marked as skipped for today.`;
    if (command === 'SOS') return `Emergency protocol activated. Alerting your designated guardians now.`;
    return '';
  }

  speak(text, { lang, languageCode, languageTag, rate = 0.96, pitch = 1.02, delayMs = 0, onEnd = null } = {}) {
    const cleanText = stripEmojiAndTags(text);
    if (!cleanText) {
      onEnd?.();
      return;
    }
    this.#clearNativeTtsWait();
    this._speakSeq = (this._speakSeq || 0) + 1;
    const mySeq = this._speakSeq;
    if (this.speakDelayTimer) {
      clearTimeout(this.speakDelayTimer);
      this.speakDelayTimer = null;
    }
    const resolvedLang = lang || languageCode || languageTag || this.getSettings().language;
    const meta = this.getLanguageMeta(resolvedLang);
    const activeTag = languageTag && languageTag !== 'auto' ? languageTag : meta.tag;

    const dispatchSpeech = () => {
      if (this._speakSeq !== mySeq) return;
      if (isNative) {
        toNative('SPEAK_TEXT', { text: cleanText, languageTag: activeTag, rate });
        if (onEnd) {
          let settled = false;
          const finish = () => {
            if (settled || this._speakSeq !== mySeq) return;
            settled = true;
            this.#clearNativeTtsWait();
            onEnd();
          };
          const onNativeSpeech = (ev) => {
            if (ev?.detail?.event === 'tts_done' || ev?.detail?.event === 'app_background') {
              finish();
            }
          };
          this._nativeTtsListener = onNativeSpeech;
          window.addEventListener('nativeSpeechEvent', onNativeSpeech);
          // Generous safety cap scaled by spoken length so long responses never cut off prematurely
          const safetyMs = Math.min(65000, Math.max(4000, cleanText.length * 115));
          this._nativeTtsTimer = setTimeout(finish, safetyMs);
        }
        return;
      }

      if (!this.speechSynthesis || typeof window === 'undefined') {
        onEnd?.();
        return;
      }

      let fallbackTimer = null;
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
          let called = false;
          const done = () => {
            if (called) return;
            called = true;
            if (fallbackTimer) clearTimeout(fallbackTimer);
            onEnd();
          };
          utterance.onend = done;
          utterance.onerror = done;
          const maxWaitMs = Math.min(11000, Math.max(2500, cleanText.length * 100));
          fallbackTimer = setTimeout(done, maxWaitMs);
        }

        this.speechSynthesis.speak(utterance);
        if (this.speechSynthesis.paused) {
          this.speechSynthesis.resume();
        }
      } catch (e) {
        console.warn('Speech synthesis failed:', e);
        if (fallbackTimer) clearTimeout(fallbackTimer);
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

  #clearNativeTtsWait() {
    if (this._nativeTtsTimer) {
      clearTimeout(this._nativeTtsTimer);
      this._nativeTtsTimer = null;
    }
    if (this._nativeTtsListener && typeof window !== 'undefined') {
      window.removeEventListener('nativeSpeechEvent', this._nativeTtsListener);
      this._nativeTtsListener = null;
    }
  }

  stopSpeaking() {
    this._speakSeq = (this._speakSeq || 0) + 1;
    this.#clearNativeTtsWait();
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
    return Boolean(isNative || window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /**
   * Conversational speech-to-text used by MediBot live voice assistant.
   * Uses native Android SpeechRecognizer inside the Expo shell, with Web Speech API fallback.
   */
  startDictation({ lang, languageCode, languageTag, onPartial, onResult, onError, onEnd, timeoutSeconds = 12 } = {}) {
    if (!this.isSpeechRecognitionSupported()) {
      onError?.({ code: 'not_supported', message: 'Microphone speech recognition is not supported on this device.' });
      return;
    }

    this.stopSpeaking();
    this.stopListening();

    const activeLang = lang || languageCode || this.getSettings().language;
    const isAutoNative = isNative && (languageTag === 'auto' || lang === 'auto');
    const activeTag = isAutoNative ? 'auto' : (languageTag || this.getLanguageMeta(activeLang).tag);
    let settled = false;
    this.isListening = true;

    const finishTimer = () => {
      if (this.listenTimer) {
        clearTimeout(this.listenTimer);
        this.listenTimer = null;
      }
    };

    if (isNative) {
      const cleanupNative = () => {
        finishTimer();
        if (this._nativeSpeechListener) {
          window.removeEventListener('nativeSpeechEvent', this._nativeSpeechListener);
          this._nativeSpeechListener = null;
        }
        this.isListening = false;
      };

      const handler = (ev) => {
        if (settled) return;
        const d = ev?.detail || {};
        if (d.event === 'partial' && d.text) {
          onPartial?.(String(d.text).trim());
        } else if (d.event === 'result') {
          settled = true;
          cleanupNative();
          const finalTxt = String(d.text || '').trim();
          if (finalTxt) onResult?.(finalTxt, d.languageTag || activeTag);
          else onError?.({ code: 'no_speech', message: 'Did not catch that.' });
          onEnd?.();
        } else if (d.event === 'error') {
          settled = true;
          cleanupNative();
          onError?.({ code: d.code || 'speech_error', message: d.code === 'permission_denied' ? 'Microphone permission denied.' : 'Could not hear clearly.' });
          onEnd?.();
        } else if (d.event === 'app_background') {
          settled = true;
          cleanupNative();
          toNative('STOP_SPEECH_RECOGNITION', {});
          onError?.({ code: 'backgrounded', message: 'Paused while app is in background.' });
          onEnd?.();
        }
      };

      this._nativeSpeechListener = handler;
      window.addEventListener('nativeSpeechEvent', handler);
      this.listenTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupNative();
        toNative('STOP_SPEECH_RECOGNITION', {});
        onError?.({ code: 'no_speech', message: 'Listening timed out.' });
        onEnd?.();
      }, timeoutSeconds * 1000);

      toNative('START_SPEECH_RECOGNITION', { languageTag: activeTag });
      return;
    }

    try {
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = activeTag;

      let latestTranscript = '';
      this.listenTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.stopListening();
        if (latestTranscript) onResult?.(latestTranscript, activeTag);
        else onError?.({ code: 'no_speech', message: 'Listening timed out.' });
        onEnd?.();
      }, timeoutSeconds * 1000);

      this.recognition.onresult = (event) => {
        if (settled) return;
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          combined += `${event.results[i][0].transcript} `;
          if (event.results[i].isFinal) hasFinal = true;
        }
        latestTranscript = combined.trim();
        if (!latestTranscript) return;
        onPartial?.(latestTranscript);
        if (hasFinal) {
          settled = true;
          this.stopListening();
          onResult?.(latestTranscript, activeTag);
          onEnd?.();
        }
      };

      this.recognition.onerror = (err) => {
        if (settled) return;
        settled = true;
        this.stopListening();
        const code = err?.error === 'not-allowed' ? 'permission_denied' : (err?.error || 'speech_error');
        onError?.({ code, message: err?.message || 'Speech recognition error.' });
        onEnd?.();
      };

      this.recognition.onend = () => {
        finishTimer();
        this.isListening = false;
        if (!settled) {
          settled = true;
          if (latestTranscript) onResult?.(latestTranscript, activeTag);
          else onError?.({ code: 'no_speech', message: 'No speech detected.' });
          onEnd?.();
        }
      };

      this.recognition.start();
    } catch (err) {
      if (!settled) {
        settled = true;
        this.stopListening();
        onError?.({ code: 'speech_error', message: err?.message || 'Could not start microphone.' });
        onEnd?.();
      }
    }
  }

  startListening({ lang, languageCode, onTranscript, onCommand, onTimeout, onError, timeoutSeconds = 8 }) {
    if (!this.isSpeechRecognitionSupported()) {
      onError?.(new Error('Voice microphone is not supported in this view.'));
      return;
    }

    if (isNative) {
      this.startDictation({
        lang,
        languageCode,
        timeoutSeconds,
        onPartial: (t) => onTranscript?.(t.toLowerCase()),
        onResult: (t) => {
          const cleaned = t.toLowerCase();
          onTranscript?.(cleaned);
          const command = this.parseCommand(cleaned);
          if (command) onCommand?.(command, cleaned);
          else onTimeout?.();
        },
        onError: (e) => {
          if (e?.code === 'no_speech') onTimeout?.();
          else onError?.(new Error(e?.message || 'Speech error'));
        },
      });
      return;
    }

    this.stopListening();
    const activeLang = lang || languageCode || this.getSettings().language;

    let settled = false;

    try {
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = this.getLanguageMeta(activeLang).tag;

      this.isListening = true;

      this.listenTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.stopListening();
        onTimeout?.();
      }, timeoutSeconds * 1000);

      this.recognition.onresult = (event) => {
        if (settled) return;
        let transcript = '';
        for (let i = 0; i < event.results.length; i += 1) {
          transcript += `${event.results[i][0].transcript} `;
        }
        const cleaned = transcript.trim().toLowerCase();
        onTranscript?.(cleaned);

        const command = this.parseCommand(cleaned);
        if (command) {
          settled = true;
          this.stopListening();
          onCommand?.(command, cleaned);
        }
      };

      this.recognition.onerror = (err) => {
        console.debug('Speech recognition error:', err);
        if (settled) return;
        settled = true;
        this.stopListening();
        onError?.(err);
      };

      this.recognition.onend = () => {
        this.isListening = false;
      };

      this.recognition.start();
    } catch (err) {
      console.warn('Speech recognition start failed:', err);
      if (!settled) {
        settled = true;
        this.stopListening();
        onError?.(err);
      }
    }
  }

  stopListening() {
    if (this.listenTimer) {
      clearTimeout(this.listenTimer);
      this.listenTimer = null;
    }
    if (this._nativeSpeechListener && typeof window !== 'undefined') {
      window.removeEventListener('nativeSpeechEvent', this._nativeSpeechListener);
      this._nativeSpeechListener = null;
    }
    if (isNative && this.isListening) {
      toNative('STOP_SPEECH_RECOGNITION', {});
    }
    if (this.recognition) {
      try {
        if (this.isListening) this.recognition.stop();
      } catch {}
      this.recognition = null;
    }
    this.isListening = false;
  }

  // ── 4. Bilingual & Multi-Language Voice Command Classifier ──────────────

  parseCommand(text = '') {
    const t = String(text || '').toLowerCase().trim();
    if (!t) return null;

    // 1. Skip / Refuse explicitly
    if (
      /\b(skip|not today|skip it|cancel|stopped)\b/i.test(t) ||
      /(छोड़ो|स्किप|नहीं लेना|chhodo)/i.test(t)
    ) {
      return 'SKIP';
    }

    // 2. Not Taken / Not Yet / No (MUST be checked BEFORE TAKE!)
    if (
      /\b(not taken|not take|not done|didn't take|did not take|haven't taken|have not taken|not yet|don't mark|dont mark|no|nope)\b/i.test(t) ||
      /(नहीं लिया|नहीं ली|नही लिया|नही ली|अभी नहीं|अभी नही|नहीं खाया|नहीं खाई|नहीं हुआ|नहीं|नही|nahi liya|nahi li|abhi nahi|nahi)/i.test(t)
    ) {
      return 'NOT_TAKEN';
    }

    // 3. Snooze / Later
    if (
      /\b(snooze|later|remind me later|10 minutes|15 minutes|wait|after some time|remind later|baad|appuram)\b/i.test(t) ||
      /(बाद में|रुको|थोड़ी देर|स्नूज़|baad mein|ruko|thodi der)/i.test(t)
    ) {
      return 'SNOOZE';
    }

    // 4. Emergency / Guardian SOS
    if (
      /\b(help|emergency|call guardian|doctor|sos|call family|chest pain)\b/i.test(t) ||
      /(मदद|बचाओ|आपातकालीन|डॉक्टर|madad|bachao)/i.test(t)
    ) {
      return 'SOS';
    }

    // 5. Read / Tell alerts
    if (/\b(read|speak|tell me|alerts|notifications|what is due|kya lena|padho)\b/i.test(t)) {
      return 'READ';
    }

    // 6. Mark as Taken (English + Hindi / Hinglish + regional phrases)
    if (
      /\b(taken|take|took|took it|done|yes|already taken|had it|finished|marked|ok|okay|eduthen|teesukunnanu)\b/i.test(t) ||
      /(ले लिया|ले ली|लिया|ली है|खा लिया|खाई|हो गया|हाँ|हां|ठीक है|दवाई ले ली|le liya|le li|le li|kha liya|kha li|ho gaya|haan)/i.test(t)
    ) {
      return 'TAKE';
    }

    return null;
  }
}

export const voiceAlertService = new VoiceAlertService();
export default voiceAlertService;
