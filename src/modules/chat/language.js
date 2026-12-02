/**
 * Automatic language detection, multilingual symptom/red-flag matching,
 * and natural speech formatting for FitSure MediBot voice & chat conversations.
 */

export const CHAT_LANGUAGES = {
  en: { code: 'en', tag: 'en-IN', name: 'English' },
  hi: { code: 'hi', tag: 'hi-IN', name: 'Hindi' },
  te: { code: 'te', tag: 'te-IN', name: 'Telugu' },
  ta: { code: 'ta', tag: 'ta-IN', name: 'Tamil' },
  kn: { code: 'kn', tag: 'kn-IN', name: 'Kannada' },
  ml: { code: 'ml', tag: 'ml-IN', name: 'Malayalam' },
  mr: { code: 'mr', tag: 'mr-IN', name: 'Marathi' },
  bn: { code: 'bn', tag: 'bn-IN', name: 'Bengali' },
  gu: { code: 'gu', tag: 'gu-IN', name: 'Gujarati' },
  pa: { code: 'pa', tag: 'pa-IN', name: 'Punjabi' },
  ur: { code: 'ur', tag: 'ur-IN', name: 'Urdu' },
  es: { code: 'es', tag: 'es-ES', name: 'Spanish' },
  fr: { code: 'fr', tag: 'fr-FR', name: 'French' },
  de: { code: 'de', tag: 'de-DE', name: 'German' },
  pt: { code: 'pt', tag: 'pt-PT', name: 'Portuguese' },
  ar: { code: 'ar', tag: 'ar-SA', name: 'Arabic' },
  ja: { code: 'ja', tag: 'ja-JP', name: 'Japanese' },
  ko: { code: 'ko', tag: 'ko-KR', name: 'Korean' },
  zh: { code: 'zh', tag: 'zh-CN', name: 'Chinese' },
};

const MARATHI_DEVANAGARI = /(माझ|मला|डोकेदुखी|डोकं|दुखत|औषध|ताप|खोकल|पोट|कसं|काय|आहे|नाही|होय|किती|तास)/;
const URDU_ARABIC = /(مجھے|سر\s*درد|بخار|دوا|کیا|نہیں|ہے)/;

const SCRIPT_RULES = [
  { regex: /[\u0C00-\u0C7F]/, code: 'te' },
  { regex: /[\u0B80-\u0BFF]/, code: 'ta' },
  { regex: /[\u0C80-\u0CFF]/, code: 'kn' },
  { regex: /[\u0D00-\u0D7F]/, code: 'ml' },
  { regex: /[\u0980-\u09FF]/, code: 'bn' },
  { regex: /[\u0A80-\u0AFF]/, code: 'gu' },
  { regex: /[\u0A00-\u0A7F]/, code: 'pa' },
  { regex: /[\u3040-\u30FF]/, code: 'ja' },
  { regex: /[\uAC00-\uD7AF]/, code: 'ko' },
  { regex: /[\u4E00-\u9FFF]/, code: 'zh' },
];

const ROMAN_TELUGU = /\b(naku|naaku|talanoppi|talnoppi|noppi|jwaram|jvaram|kaduputho|kadupu|gunde|em\s*cheyali|emiti|ela|eppudu|ippudu|enduku|bhojanam|cheppandi|teesukovali|thinnanu|mandulu|mandu|daggutunnanu|daggu|oka|roju|chala|konchem|meeru|undi|undhi|ledu|ledhu)\b/i;
const ROMAN_HINDI = /\b(mujhe|mujhko|mera|meri|mere|sar\s*dard|sir\s*dard|sirdard|pet\s*dard|bukhar|bukhaar|khansi|khaansi|dawai|dawa|dava|khana|khaana|kyun|kab|kaise|kya|batao|bataiye|chahiye|theek|thik|nahi|nhi|haan|bahut|thoda|dard|hai|hain|hoon|hu|lag\s*raha|ho\s*raha)\b/i;
const ROMAN_TAMIL = /\b(ennaku|enaku|enakku|talai\s*vali|thalai\s*vali|thalaivali|kaichal|kaaychal|irumal|vayiru|marundhu|marunthu|enna|eppadi|epdi|eppo|sollunga|irukku|iruku|illa|romba)\b/i;
const ROMAN_KANNADA = /\b(nanage|talenovu|jvara|kemmu|hotte\s*novu|aushadhi|enu|hege|yavaga|heli|ide|illa|tumba)\b/i;
const ROMAN_MALAYALAM = /\b(enikku|thalavedana|pani|chuma|vayar|marunnu|enthu|engane|eppol|parayoo|undu|illa|valare)\b/i;
const SPANISH_HINTS = /\b(tengo|dolor|cabeza|fiebre|est[oó]mago|medicina|medicamento|gracias|hola|c[oó]mo|cu[aá]ndo|d[oó]nde|puedo|ayuda|mareo|tos)\b|[áéíóúñ¿¡]/i;
const FRENCH_HINTS = /\b(bonjour|merci|mal\s+[aà]|t[eê]te|fi[eè]vre|m[eé]dicament|douleur|depuis|comment|puis-je|toux|j'ai)\b/i;
const GERMAN_HINTS = /\b(hallo|ich\s+habe|kopfschmerzen|fieber|schmerzen|bauchschmerzen|husten|kann\s+ich|medikament|danke|bitte|wann)\b|[äöüß]/i;

export function normalizeLanguageHint(hint) {
  if (!hint || typeof hint !== 'string') return null;
  const code = hint.trim().toLowerCase().split(/[-_]/)[0];
  return CHAT_LANGUAGES[code] ?? null;
}

export function detectLanguage(text = '', hint = null) {
  const s = String(text || '').trim();
  const hinted = normalizeLanguageHint(hint);
  if (!s) return hinted || CHAT_LANGUAGES.en;

  if (/[\u0900-\u097F]/.test(s)) {
    return MARATHI_DEVANAGARI.test(s) ? CHAT_LANGUAGES.mr : CHAT_LANGUAGES.hi;
  }
  for (const rule of SCRIPT_RULES) {
    if (rule.regex.test(s)) return CHAT_LANGUAGES[rule.code];
  }
  if (/[\u0600-\u06FF]/.test(s)) {
    return URDU_ARABIC.test(s) ? CHAT_LANGUAGES.ur : CHAT_LANGUAGES.ar;
  }

  const teMatches = (s.match(new RegExp(ROMAN_TELUGU.source, 'gi')) || []).length;
  const hiMatches = (s.match(new RegExp(ROMAN_HINDI.source, 'gi')) || []).length;
  const taMatches = (s.match(new RegExp(ROMAN_TAMIL.source, 'gi')) || []).length;
  const knMatches = (s.match(new RegExp(ROMAN_KANNADA.source, 'gi')) || []).length;
  const mlMatches = (s.match(new RegExp(ROMAN_MALAYALAM.source, 'gi')) || []).length;

  if (teMatches >= 2 || (teMatches === 1 && s.split(/\s+/).length <= 6 && hiMatches === 0)) {
    return CHAT_LANGUAGES.te;
  }
  if (hiMatches >= 2 || (hiMatches === 1 && /\b(hai|hain|hoon|hu|dard|bukhar|dawai|mujhe|batao)\b/i.test(s))) {
    return CHAT_LANGUAGES.hi;
  }
  if (taMatches >= 2 || (taMatches === 1 && /\b(ennaku|enaku|enakku|irukku|marundhu|kaichal)\b/i.test(s))) {
    return CHAT_LANGUAGES.ta;
  }
  if (knMatches >= 2 || (knMatches === 1 && /\b(nanage|talenovu|jvara|aushadhi|ide)\b/i.test(s))) {
    return CHAT_LANGUAGES.kn;
  }
  if (mlMatches >= 2 || (mlMatches === 1 && /\b(enikku|thalavedana|pani|marunnu|undu)\b/i.test(s))) {
    return CHAT_LANGUAGES.ml;
  }

  if (SPANISH_HINTS.test(s) && !/\b(pain|headache|medicine)\b/i.test(s)) return CHAT_LANGUAGES.es;
  if (FRENCH_HINTS.test(s)) return CHAT_LANGUAGES.fr;
  if (GERMAN_HINTS.test(s) && !/\b(my|the|is|with|have)\b/i.test(s)) return CHAT_LANGUAGES.de;

  const words = s.split(/\s+/).filter(Boolean);
  const isNeutralShort = /^[\d\s.,/+-]+$/.test(s) || /^(ok|okay|yes|no|hmm|hm|1|2|3|4|5|6|7|8|9|10)$/i.test(s);
  const clearlyEnglish = /\b(the|what|should|when|have|headache|fever|medicine|please|could|would|taking|doctor|started|today|morning|pain|hours|days|eat|food|meal|sugar)\b/i.test(s);
  if (hinted && hinted.code !== 'en' && (isNeutralShort || (words.length <= 4 && !clearlyEnglish))) {
    return hinted;
  }

  return CHAT_LANGUAGES.en;
}

export function detectMultilingualSymptom(text = '') {
  const s = String(text || '').toLowerCase();
  if (/(headache|head pain|migraine|सिरदर्द|सर\s*दर्द|sar\s*dard|sir\s*dard|sirdard|తలనొప్పి|talanoppi|தலைவலி|thalaivali|ತಲೆನೋವು|talenovu|തലവേദന|thalavedana|डोकेदुखी|dolor de cabeza|mal [àa] la t[êe]te|kopfschmerzen)/i.test(s)) {
    return 'headache';
  }
  if (/(chest pain|chest tight|सीने में दर्द|छाती में दर्द|seene mein dard|ఛాతీ(?:\s*లో)?\s*నొప్పి|chati noppi|மார்பு வலி|ಎದೆ\s*ನೋವು|ನೆಂಜು\s*ನೋವು|നെഞ്ച്\s*വേദന|dolor de pecho)/i.test(s)) {
    return 'chest pain';
  }
  if (/(fever|chills|temperature|बुखार|तेज बुखार|bukhar|bukhaar|జ్వరం|jwaram|jvaram|காய்ச்சல்|kaichal|ಜ್ವರ|\bjvara\b|പനി|\bpani\b|fiebre|fi[èe]vre|fieber)/i.test(s)) {
    return 'fever';
  }
  if (/(stomach|abdomen|belly|acidity|gas|diarrh|loose motion|vomit|पेट\s*दर्द|गैस|उल्टी|दस्त|pet\s*dard|కడుపు\s*నొప్పి|వాంతులు|kadupu\s*noppi|வயிற்று|ಹೊಟ್ಟೆ\s*ನೋವು|hotte\s*novu|വയറുവേദന|dolor de est[óo]mago)/i.test(s)) {
    return 'stomach pain';
  }
  if (/(cough|cold|phlegm|wheez|sore throat|throat|खांसी|सर्दी|जुकाम|गले में खराश|khansi|దగ్గు|జలుబు|గొంతు|daggu|இருமல்|சளி|ಕೆಮ್ಮು|kemmu|ചുമ|chuma|tos|toux|husten)/i.test(s)) {
    return 'cough';
  }
  if (/(dizz|vertigo|spinning|चक्कर|chakkar|తలతిరగడం|మత్తు|தலைச்சுற்றல்|ತಲೆ\s*ಸುತ್ತು|തലകറക്കം|mareo|vertige|schwindel)/i.test(s)) {
    return 'dizziness';
  }
  if (/(back pain|joint|knee|neck pain|shoulder|कमर दर्द|घुटने|जोड़ों|నడుము నొప్పి|మోకాలు|முதுகு வலி|ಬೆನ್ನು\s*ನೋವು|നടുവേദന)/i.test(s)) {
    return 'back pain';
  }
  return null;
}

export function detectMultilingualRedFlag(text = '') {
  const s = String(text || '').toLowerCase();
  if (/(सीने\s*में\s*(?:तेज\s*)?दर्द|छाती\s*में\s*(?:तेज\s*)?दर्द|ఛాతీ(?:\s*లో)?\s*(?:తీవ్రమైన\s*)?నొప్పి|மார்பு\s*வலி)/i.test(s)) {
    return {
      trigger: 'chest pain',
      message: 'Severe chest pain or pressure requires immediate emergency attention.',
    };
  }
  if (/(सांस\s*लेने\s*में\s*(?:बहुत\s*)?(?:दिक्कत|तकलीफ|कठिनाई)|శ్వాస\s*తీసుకోవడంలో\s*ఇబ్బంది|శ్వాస\s*ఆడకపోవడం|மூச்சு\s*திணறல்)/i.test(s)) {
    return {
      trigger: 'shortness of breath',
      message: 'Difficulty breathing or sudden shortness of breath is a critical symptom.',
    };
  }
  if (/(बेहोश|चक्कर\s*आकर\s*गिर|స్పృహ\s*తప్పి)/i.test(s)) {
    return {
      trigger: 'loss of consciousness',
      message: 'Fainting or loss of consciousness requires urgent clinical evaluation.',
    };
  }
  return null;
}

const LOCALIZED_EMERGENCY = {
  hi: 'आपातकालीन चेतावनी: यह एक गंभीर आपातकालीन लक्षण हो सकता है। कृपया तुरंत 112 पर कॉल करें या नजदीकी अस्पताल के इमरजेंसी विभाग में जाएं।',
  te: 'అత్యవసర హెచ్చరిక: ఇది అత్యవసర ఆరోగ్య పరిస్థితి కావచ్చు. దయచేసి వెంటనే 112 కు కాల్ చేయండి లేదా సమీపంలోని అత్యవసర ఆసుపత్రికి వెళ్ళండి.',
  ta: 'அவசர எச்சரிக்கை: இது அவசர மருத்துவ நிலையாக இருக்கலாம். உடனடியாக 112 ஐ அழைக்கவும் அல்லது அருகிலுள்ள அவசர சிகிச்சைப் பிரிவுக்குச் செல்லவும்.',
  kn: 'ತುರ್ತು ಎಚ್ಚರಿಕೆ: ಇದು ತುರ್ತು ಆರೋಗ್ಯ ಸ್ಥಿತಿಯಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ತಕ್ಷಣ 112 ಗೆ ಕರೆ ಮಾಡಿ ಅಥವಾ ಹತ್ತಿರದ ತುರ್ತು ಚಿಕಿತ್ಸಾ ಘಟಕಕ್ಕೆ ಹೋಗಿ.',
  ml: 'അടിയന്തര മുന്നറിയിപ്പ്: ഇത് അടിയന്തര ആരോഗ്യാവസ്ഥയായിരിക്കാം. ദയവായി ഉടൻ 112-ൽ വിളിക്കുകയോ അടുത്തുള്ള എമർജൻസി വിഭാഗത്തിൽ പോകുകയോ ചെയ്യുക.',
  mr: 'तात्काळ इशारा: ही गंभीर वैद्यकीय आणीबाणी असू शकते. कृपया तात्काळ 112 वर कॉल करा किंवा जवळच्या इमर्जन्सी विभागात जा.',
  bn: 'জরুরি সতর্কতা: এটি একটি জরুরি চিকিৎসা পরিস্থিতি হতে পারে। অনুগ্রহ করে অবিলম্বে 112 নম্বরে কল করুন অথবা নিকটস্থ জরুরি বিভাগে যান।',
  gu: 'કટોકટીની ચેતવણી: આ ગંભીર સ્થિતિ હોઈ શકે છે. કૃપા કરીને તરત જ 112 પર કૉલ કરો અથવા નજીકના ઇમરજન્સી વિભાગમાં જાઓ.',
  es: 'ALERTA DE EMERGENCIA: Esto puede ser una emergencia médica grave. Por favor llame de inmediato al 112 o 911 o acuda a urgencias.',
  fr: 'ALERTE D\'URGENCE : Cela peut être une urgence médicale grave. Appelez immédiatement le 112 ou rendez-vous aux urgences.',
};

export function localizedEmergencyText(langCode = 'en', fallbackMessage = '') {
  if (LOCALIZED_EMERGENCY[langCode]) return LOCALIZED_EMERGENCY[langCode];
  return `🚨 **EMERGENCY WARNING**: ${fallbackMessage} Please seek immediate emergency medical care (call 112 / 911 / 999) or go to the nearest emergency department right now.`;
}

const FALLBACK_FIELD_QUESTIONS = {
  hi: {
    temperatureReading: {
      question: 'क्या आपने थर्मामीटर से बुखार नापा है, और यह कितने दिनों से है?',
      options: ['हल्का बुखार (99°F–100.4°F), 1–2 दिन', 'मध्यम बुखार (100.5°F–102°F), 2–3 दिन', 'तेज बुखार (102°F / 39°C से अधिक)', 'बहुत गर्म महसूस हो रहा है (थर्मामीटर नहीं है)'],
    },
    onset: { question: 'यह लक्षण अचानक शुरू हुआ या धीरे-धीरे बढ़ा?', options: ['अचानक शुरू हुआ', 'धीरे-धीरे बढ़ा'] },
    severity: { question: 'यह परेशानी 1 (हल्का) से 10 (बहुत तेज) के बीच कितनी गंभीर है?', options: ['1-3 (हल्का)', '4-6 (मध्यम)', '7-10 (तेज)'] },
    duration: { question: 'यह समस्या कितने समय से हो रही है?', options: ['आज कुछ घंटे से', '1 से 2 दिन', '3 से अधिक दिन'] },
    character: { question: 'दर्द या परेशानी किस तरह की महसूस हो रही है?', options: ['हल्का दर्द / भारीपन', 'तेज या चुभने वाला', 'धड़कन जैसा दर्द'] },
    associatedSymptoms: { question: 'क्या इसके साथ कोई और लक्षण भी हैं जैसे बुखार, मतली या चक्कर?', options: ['बुखार', 'मतली / उल्टी', 'चक्कर', 'कोई अन्य लक्षण नहीं'] },
  },
  te: {
    temperatureReading: {
      question: 'మీరు థర్మామీటర్‌తో జ్వరం కొలిచారా, మరియు ఇది ఎన్ని రోజులుగా ఉంది?',
      options: ['తేలికపాటి జ్వరం (99°F–100.4°F), 1–2 రోజులు', 'మధ్యస్థ జ్వరం (100.5°F–102°F), 2–3 రోజులు', 'తీవ్ర జ్వరం (102°F / 39°C కంటే ఎక్కువ)', 'చాలా వేడిగా అనిపిస్తోంది (థర్మామీటర్ లేదు)'],
    },
    onset: { question: 'ఈ లక్షణం అకస్మాత్తుగా మొదలైందా లేక నెమ్మదిగా మొదలైందా?', options: ['అకస్మాత్తుగా మొదలైంది', 'నెమ్మదిగా మొదలైంది'] },
    severity: { question: 'ఈ ఇబ్బంది 1 (తేలికపాటి) నుండి 10 (తీవ్రమైనది) వరకు ఎంత తీవ్రంగా ఉంది?', options: ['1-3 (తక్కువ)', '4-6 (మధ్యస్థం)', '7-10 (తీవ్రం)'] },
    duration: { question: 'ఈ సమస్య ఎంత కాలం నుండి ఉంది?', options: ['ఈ రోజు కొన్ని గంటలుగా', '1 నుండి 2 రోజులు', 'ఒక వారం'] },
    character: { question: 'ఈ నొప్పి లేదా అసౌకర్యం ఎలా అనిపిస్తోంది?', options: ['మందమైన నొప్పి / భారం', 'తీవ్రమైన నొప్పి', 'కొట్టుకుంటున్నట్లు నొప్పి'] },
    associatedSymptoms: { question: 'దీనితో పాటు జ్వరం, వికారం లేదా తలతిరగడం వంటి ఇతర లక్షణాలు ఉన్నాయా?', options: ['జ్వరం', 'వికారం / వాంతి', 'తలతిరగడం', 'ఇతర లక్షణాలు లేవు'] },
  },
  ta: {
    temperatureReading: {
      question: 'நீங்கள் தெர்மாமீட்டரில் காய்ச்சலை அளந்தீர்களா, எத்தனை நாட்களாக உள்ளது?',
      options: ['லேசான காய்ச்சல் (99°F–100.4°F), 1–2 நாட்கள்', 'மிதமான காய்ச்சல் (100.5°F–102°F), 2–3 நாட்கள்', 'அதிக காய்ச்சல் (102°F க்கு மேல்)', 'உடல் மிகவும் சூடாக உள்ளது (தெர்மாமீட்டர் இல்லை)'],
    },
    onset: { question: 'இது திடீரென தொடங்கியதா அல்லது மெதுவாக வந்ததா?', options: ['திடீரென', 'மெதுவாக'] },
    severity: { question: 'வலி அல்லது அசௌகரியம் எவ்வளவு கடுமையாக உள்ளது (1 முதல் 10)?', options: ['1-3 (லேசானது)', '4-6 (மிதமானது)', '7-10 (கடுமையானது)'] },
    duration: { question: 'இந்த பிரச்சனை எவ்வளவு காலமாக உள்ளது?', options: ['இன்று சில மணி நேரம்', '1 முதல் 2 நாட்கள்', 'ஒரு வாரம்'] },
    associatedSymptoms: { question: 'இதனுடன் காய்ச்சல், குமட்டல் அல்லது தலைச்சுற்றல் உள்ளதா?', options: ['காய்ச்சல்', 'குமட்டல்', 'தலைச்சுற்றல்', 'வேறு அறிகுறிகள் இல்லை'] },
  },
  kn: {
    temperatureReading: {
      question: 'ನೀವು ಥರ್ಮಾಮೀಟರ್‌ನಲ್ಲಿ ಜ್ವರವನ್ನು ಅಳೆದಿದ್ದೀರಾ, ಮತ್ತು ಎಷ್ಟು ದಿನಗಳಿಂದ ಇದೆ?',
      options: ['ಸೌಮ್ಯ ಜ್ವರ (99°F–100.4°F), 1–2 ದಿನಗಳು', 'ಮಧ್ಯಮ ಜ್ವರ (100.5°F–102°F), 2–3 ದಿನಗಳು', 'ಹೆಚ್ಚು ಜ್ವರ (102°F ಕ್ಕಿಂತ ಹೆಚ್ಚು)', 'ಬಹಳ ಬಿಸಿಯಾಗಿ ಅನಿಸುತ್ತಿದೆ (ಥರ್ಮಾಮೀಟರ್ ಇಲ್ಲ)'],
    },
    onset: { question: 'ಈ ಲಕ್ಷಣವು ಹಠಾತ್ತನೆ ಶುರುವಾಯಿತೇ ಅಥವಾ ನಿಧಾನವಾಗಿ ಶುರುವಾಯಿತೇ?', options: ['ಹಠಾತ್ತನೆ', 'ನಿಧಾನವಾಗಿ'] },
    severity: { question: 'ಈ ತೊಂದರೆ 1 ರಿಂದ 10 ರಲ್ಲಿ ಎಷ್ಟು ತೀವ್ರವಾಗಿದೆ?', options: ['1-3 (ಕಡಿಮೆ)', '4-6 (ಮಧ್ಯಮ)', '7-10 (ತೀವ್ರ)'] },
    associatedSymptoms: { question: 'ಜ್ವರ, ವಾಕರಿಕೆ ಅಥವಾ ತಲೆತಿರುಗುವಿಕೆ ಇದೆಯೇ?', options: ['ಜ್ವರ', 'ವಾಕರಿಕೆ', 'ತಲೆತಿರುಗುವಿಕೆ', 'ಬೇರೆ ಲಕ್ಷಣಗಳಿಲ್ಲ'] },
  },
  ml: {
    temperatureReading: {
      question: 'നിങ്ങൾ തെർമോമീറ്റർ ഉപയോഗിച്ച് പനി അളന്നിട്ടുണ്ടോ, എത്ര ദിവസമായി?',
      options: ['നേരിയ പനി (99°F–100.4°F), 1–2 ദിവസം', 'മിതമായ പനി (100.5°F–102°F), 2–3 ദിവസം', 'കടുത്ത പനി (102°F-ൽ കൂടുതൽ)', 'ശരീരം ചൂടായിരിക്കുന്നു (തെർമോമീറ്റർ ഇല്ല)'],
    },
    onset: { question: 'ഇത് പെട്ടെന്ന് തുടങ്ങിയതാണോ അതോ പതുക്കെ കൂടിയതാണോ?', options: ['പെട്ടെന്ന്', 'പതുക്കെ'] },
    severity: { question: 'ഈ അസ്വസ്ഥത 1 മുതൽ 10 വരെ എത്ര കഠിനമാണ്?', options: ['1-3 (കുറവ്)', '4-6 (മിതമായത്)', '7-10 (കഠിനം)'] },
    associatedSymptoms: { question: 'ഇതോടൊപ്പം പനി, ഓക്കാനം, അല്ലെങ്കിൽ തലകറക്കം ഉണ്ടോ?', options: ['പനി', 'ഓക്കാനം', 'തലകറക്കം', 'മറ്റ് ലക്ഷണങ്ങളില്ല'] },
  },
};

export function localizeFallbackQuestion(envelope, langCode = 'en') {
  if (!envelope) return null;
  const localized = FALLBACK_FIELD_QUESTIONS[langCode]?.[envelope.field];
  if (!localized) return envelope;
  return {
    ...envelope,
    question: localized.question,
    title: localized.question,
    options: localized.options,
  };
}

/**
 * Extracts clean conversational text & structured followUp metadata from raw LLM output.
 * Never allows raw JSON envelopes ({message, followUp, isComplete}) or escaped "\n" literals to leak to users.
 */
export function extractCleanReplyPayload(raw = '') {
  let text = String(raw || '')
    .replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const tryParseObject = (candidate) => {
    if (!candidate || typeof candidate !== 'string') return null;
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
    } catch {
      // Handle JSON with literal unescaped newlines inside quoted strings
      try {
        const repaired = candidate
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/\r?\n/g, '\\n');
        const obj = JSON.parse(repaired);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
      } catch {}
    }
    return null;
  };

  let parsed = null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) parsed = tryParseObject(fenced[1].trim());

  if (!parsed) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      parsed = tryParseObject(text.slice(start, end + 1));
    }
  }

  let message = text;
  let spokenReply = null;
  let followUp = null;
  let isComplete;
  let extra = {};

  if (parsed) {
    extra = parsed;
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      message = parsed.message;
    } else if (typeof parsed.text === 'string' && parsed.text.trim()) {
      message = parsed.text;
    }
    if (typeof parsed.spokenReply === 'string' && parsed.spokenReply.trim()) {
      spokenReply = parsed.spokenReply;
    }
    if (parsed.followUp && typeof parsed.followUp === 'object') {
      followUp = parsed.followUp;
    }
    if (parsed.isComplete !== undefined) {
      isComplete = Boolean(parsed.isComplete);
    }
    // Unwrap accidental double-encoded JSON inside message
    if (typeof message === 'string' && /^\s*\{[\s\S]*"message"\s*:/.test(message)) {
      const inner = extractCleanReplyPayload(message);
      if (inner.message) message = inner.message;
      if (!spokenReply && inner.spokenReply) spokenReply = inner.spokenReply;
      if (!followUp && inner.followUp) followUp = inner.followUp;
      if (isComplete === undefined && inner.isComplete !== undefined) isComplete = inner.isComplete;
    }
  } else if (/"message"\s*:/.test(text)) {
    // Recover from truncated/partial JSON response so raw JSON never displays on screen
    const msgMatch = text.match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/s)
      || text.match(/"message"\s*:\s*"([\s\S]*?)(?:","(?:spokenReply|followUp|isComplete|question|options)"|"\s*\}|$)/);
    if (msgMatch?.[1]) {
      message = msgMatch[1];
    }
    const spokenMatch = text.match(/"spokenReply"\s*:\s*"((?:\\.|[^"\\])*)"/s);
    if (spokenMatch?.[1]) spokenReply = spokenMatch[1];
    const qMatch = text.match(/"question"\s*:\s*"((?:\\.|[^"\\])*)"/s);
    const fMatch = text.match(/"field"\s*:\s*"((?:\\.|[^"\\])*)"/s);
    if (qMatch?.[1]) {
      followUp = { field: fMatch?.[1] || 'symptom', question: qMatch[1], options: [] };
    }
  }

  const normalizeDisplay = (val) => String(val || '')
    .replace(/```(?:json)?[\s\S]*?```/gi, '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\s*\[(?:Record|Source)s?:[^\]]*\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanMessage = normalizeDisplay(message);
  const cleanSpoken = spokenReply ? normalizeDisplay(spokenReply) : null;

  return {
    message: cleanMessage,
    spokenReply: cleanSpoken,
    followUp,
    isComplete,
    parsed: extra,
  };
}

export function toSpokenReply(text = '', { maxChars = 3000 } = {}) {
  const unwrapped = /"message"\s*:/.test(String(text || ''))
    ? extractCleanReplyPayload(text).message
    : String(text || '');
  const clean = unwrapped
    .replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[(?:Record|Source)s?:[^\]]*\]/gi, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/^\s*[-•*+]\s+/gm, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, '. ')
    .replace(/\s*\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!clean || clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastStop = Math.max(slice.lastIndexOf('.'), slice.lastIndexOf('?'), slice.lastIndexOf('।'), slice.lastIndexOf('!'));
  return (lastStop > maxChars * 0.45 ? slice.slice(0, lastStop + 1) : `${slice.trim()}...`).trim();
}

export function toSpokenText(text = '', maxChars = 3000) {
  return toSpokenReply(text, { maxChars });
}

const UNCLEAR_FILLER_REGEX = /^(?:[.\-_?!~,*]+|\.{2,}|uh+|um+|hmm+|hm+|ah+|er+|mm+|mhm+|\[(?:inaudible|unintelligible|noise|silence)\]|noise)$/i;
const GREETING_REGEX = /^(?:hi|hey|hello|namaste|vanakkam|namaskaram|good\s+(?:morning|afternoon|evening))$/i;

export function isUnclearSpeechInput(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return true;
  if (GREETING_REGEX.test(clean)) return false;
  if (UNCLEAR_FILLER_REGEX.test(clean)) return true;
  const meaningful = clean.replace(/[\s\p{P}\p{S}]/gu, '');
  return meaningful.length < 2;
}

export function buildClarificationPayload(langCode = 'en') {
  const templates = {
    hi: {
      message: 'मुझे आपकी बात ठीक से सुनाई नहीं दी। कृपया दोबारा बताएं कि आप किस बारे में मदद चाहते हैं?',
      question: 'आप किस विषय पर बात करना चाहते हैं?',
      options: ['लक्षण या तबीयत के बारे में', 'दवा या प्रिस्क्रिप्शन के बारे में', 'खाना या पोषण के बारे में', 'व्यायाम या दिनचर्या के बारे में'],
    },
    te: {
      message: 'మీరు చెప్పింది నాకు స్పష్టంగా వినిపించలేదు. దయచేసి మళ్ళీ చెప్పండి — దేని గురించి సహాయం కావాలి?',
      question: 'మీరు దేని గురించి తెలుసుకోవాలనుకుంటున్నారు?',
      options: ['లక్షణాలు లేదా ఆరోగ్య సమస్య', 'మందులు లేదా ప్రిస్క్రిప్షన్', 'ఆహారం మరియు పోషణ', 'వ్యాయామం మరియు నడక'],
    },
    ta: {
      message: 'நீங்கள் கூறியது தெளிவாகக் கேட்கவில்லை. தயவுசெய்து மீண்டும் கூறவும் — எதைப் பற்றி உதவி வேண்டும்?',
      question: 'நீங்கள் எதைப் பற்றி கேட்க விரும்புகிறீர்கள்?',
      options: ['அறிகுறிகள் / உடல்நிலை', 'மருந்துகள் / மருந்துச்சீட்டு', 'உணவு மற்றும் ஊட்டச்சத்து', 'உடற்பயிற்சி / நடைபயிற்சி'],
    },
    en: {
      message: "I didn't catch that clearly. Could you please repeat what you'd like help with?",
      question: 'What would you like to talk about?',
      options: ['Symptoms or how I feel', 'Medicines or prescription schedule', 'Food, meals, or nutrition', 'Exercise or daily activity'],
    },
  };
  const chosen = templates[langCode] || templates.en;
  return {
    message: chosen.message,
    spokenReply: `${chosen.message} ${chosen.question}`,
    followUp: {
      id: `q-clarify-${Date.now()}`,
      type: 'single_choice',
      field: 'clarify_topic',
      question: chosen.question,
      title: chosen.question,
      options: chosen.options,
    },
  };
}
