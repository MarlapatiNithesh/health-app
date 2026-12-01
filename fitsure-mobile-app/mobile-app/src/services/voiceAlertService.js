/**
 * Voice Alert & Speech Action Service (FitSure Mobile)
 * Provides bilingual (English / Hindi) two-way interactive voice reminders:
 * 1. Persistent voice & language preferences (localStorage)
 * 2. Gentle earcon sound generation (Web Audio API)
 * 3. Elder-friendly spoken voice announcements (SpeechSynthesis TTS in English & Hindi)
 * 4. 8-second speech recognition listening window (SpeechRecognition STT)
 * 5. Bilingual command parsing ("Taken" / "ले लिया" -> auto-logs dose in care plan)
 */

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
  }

  // ── 0. Persistent Voice & Language Settings ────────────────────────────────

  getSettings() {
    if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS };
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        language: parsed?.language === 'hi' ? 'hi' : 'en',
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(patch = {}) {
    const next = {
      ...this.getSettings(),
      ...patch,
      language: (patch?.language ?? this.getSettings().language) === 'hi' ? 'hi' : 'en',
    };
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
        window.dispatchEvent(new CustomEvent(VOICE_SETTINGS_EVENT, { detail: next }));
      } catch {
        // ignore storage quota errors
      }
    }
    return next;
  }

  // ── 1. Web Audio Earcons (Zero asset dependency) ───────────────────────────

  getAudioContext() {
    if (!this.audioCtx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.audioCtx = new AudioCtx();
      }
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
      const freqs = [523.25, 659.25, 783.99];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);

        gain.gain.setValueAtTime(0, now + idx * 0.16);
        gain.gain.linearRampToValueAtTime(0.25, now + idx * 0.16 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.45);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.48);
      });
    } else if (type === 'meal') {
      [440, 554.37, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);

        gain.gain.setValueAtTime(0, now + idx * 0.12);
        gain.gain.linearRampToValueAtTime(0.2, now + idx * 0.12 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.5);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.55);
      });
    } else if (type === 'emergency') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.linearRampToValueAtTime(587, now + 0.25);
      osc.frequency.linearRampToValueAtTime(880, now + 0.5);

      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.7);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.75);
    }
  }

  // ── 2. Bilingual Prompt Builder & Speech Synthesis (TTS) ───────────────────

  buildPrompt({ type = 'medicine', title = '', subtitle = '', lang } = {}) {
    const activeLang = lang || this.getSettings().language;
    const cleanTitle = String(title || '').replace(/^Time for\s+/i, '').trim();

    if (activeLang === 'hi') {
      if (type === 'meal') {
        return `भोजन का समय हो गया है: ${cleanTitle}। ${subtitle || 'कृपया संतुलित भोजन और पानी लें'}। हो जाने पर 'हो गया' या 'Done' बोलें।`;
      }
      if (type === 'emergency') {
        return `आपातकालीन स्वास्थ्य चेतावनी: ${cleanTitle}। ${subtitle || ''}। मदद के लिए 'मदद' बोलें या एस ओ एस बटन दबाएँ।`;
      }
      return `आपकी दवाई ${cleanTitle} लेने का समय हो गया है। ${subtitle || 'कृपया पानी के साथ लें'}। दवाई लेने के बाद 'ले लिया' या 'Taken' बोलें, या 'Snooze' बोलें।`;
    }

    if (type === 'meal') {
      return `Time for your meal: ${cleanTitle}. ${subtitle || 'Remember your water and balanced nutrition'}. Say 'Done' or 'Snooze'.`;
    }
    if (type === 'emergency') {
      return `Emergency alert: ${cleanTitle}. ${subtitle || ''}. Say 'Help' or tap SOS to dispatch your guardian circle immediately.`;
    }
    return `Time for your ${cleanTitle}. ${subtitle || 'Please take with water'}. Say 'Taken' to mark as taken, or say 'Snooze'.`;
  }

  buildReplySpeech(command, { title = '', lang } = {}) {
    const activeLang = lang || this.getSettings().language;
    const cleanTitle = String(title || '').replace(/^Time for\s+/i, '').trim();

    if (activeLang === 'hi') {
      if (command === 'TAKE') return `धन्यवाद। ${cleanTitle} दर्ज कर लिया गया है।`;
      if (command === 'NOT_TAKEN') return `ठीक है, दवाई अभी नहीं ली गई है। मैं 15 मिनट बाद फिर याद दिलाऊँगी।`;
      if (command === 'SNOOZE') return `ठीक है, मैं 15 मिनट बाद फिर याद दिलाऊँगी।`;
      if (command === 'SKIP') return `दवाई आज के लिए छोड़ दी गई है।`;
      if (command === 'SOS') return `आपातकालीन सहायता सक्रिय। आपके अभिभावकों को तुरंत सूचित किया जा रहा है।`;
      return '';
    }

    if (command === 'TAKE') return `Marked ${cleanTitle} as taken. Great job!`;
    if (command === 'NOT_TAKEN') return `Okay, not marked as taken. I will remind you again in 15 minutes.`;
    if (command === 'SNOOZE') return `Okay, I will remind you again in 15 minutes.`;
    if (command === 'SKIP') return `Dose marked as skipped for today.`;
    if (command === 'SOS') return `Emergency protocol activated. Alerting your designated guardians now.`;
    return '';
  }

  speak(text, { lang, rate = 0.92, pitch = 1.02, onEnd = null } = {}) {
    if (!this.speechSynthesis || typeof window === 'undefined' || !text) {
      if (onEnd) onEnd();
      return;
    }

    const activeLang = lang || this.getSettings().language;
    let fallbackTimer = null;

    try {
      this.speechSynthesis.cancel();

      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.rate = rate;
      utterance.pitch = pitch;
      utterance.lang = activeLang === 'hi' ? 'hi-IN' : 'en-IN';

      const voices = this.speechSynthesis.getVoices?.() || [];
      if (activeLang === 'hi') {
        const hindiVoice =
          voices.find((v) => /hi-IN/i.test(v.lang)) ||
          voices.find((v) => /hindi|हिन्दी|lekha/i.test(v.name));
        if (hindiVoice) utterance.voice = hindiVoice;
      } else {
        const indianEnglish = voices.find((v) => /en-IN/i.test(v.lang));
        const naturalEnglish = voices.find((v) => /Natural|Google|Samantha|en-US|en-GB/i.test(v.name) && /^en/i.test(v.lang));
        if (indianEnglish) utterance.voice = indianEnglish;
        else if (naturalEnglish) utterance.voice = naturalEnglish;
      }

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
        // Safety timeout: browsers sometimes block/stall TTS without firing onend
        const maxWaitMs = Math.min(11000, Math.max(2500, text.length * 100));
        fallbackTimer = setTimeout(done, maxWaitMs);
      }

      this.speechSynthesis.speak(utterance);
      if (this.speechSynthesis.paused) {
        this.speechSynthesis.resume();
      }
    } catch (e) {
      console.warn('Speech synthesis failed:', e);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (onEnd) onEnd();
    }
  }

  stopSpeaking() {
    if (this.speechSynthesis) {
      this.speechSynthesis.cancel();
    }
  }

  // ── 3. Voice Recognition & 8-Second Command Listener (STT) ─────────────────

  isSpeechRecognitionSupported() {
    if (typeof window === 'undefined') return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  startListening({ lang, onTranscript, onCommand, onTimeout, onError, timeoutSeconds = 8 }) {
    if (!this.isSpeechRecognitionSupported()) {
      onError?.(new Error('Speech recognition not supported in this browser.'));
      return;
    }

    this.stopListening();
    const activeLang = lang || this.getSettings().language;

    let settled = false;

    try {
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = activeLang === 'hi' ? 'hi-IN' : 'en-IN';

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
        for (let i = 0; i < event.results.length; i++) {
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
    if (this.recognition) {
      try {
        if (this.isListening) this.recognition.stop();
      } catch {}
      this.recognition = null;
    }
    this.isListening = false;
  }

  // ── 4. Bilingual (English + Hindi) Voice Command Classifier ────────────────

  parseCommand(text = '') {
    const t = text.toLowerCase().trim();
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
      /\b(snooze|later|remind me later|10 minutes|15 minutes|wait|after some time|remind later)\b/i.test(t) ||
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

    // 5. Mark as Taken (English + Hindi / Hinglish)
    if (
      /\b(taken|take|took|took it|done|yes|already taken|had it|finished|marked|ok|okay)\b/i.test(t) ||
      /(ले लिया|ले ली|लिया|ली है|खा लिया|खाई|हो गया|हाँ|हां|ठीक है|दवाई ले ली|le liya|le li|kha liya|ho gaya|haan)/i.test(t)
    ) {
      return 'TAKE';
    }

    return null;
  }
}

export const voiceAlertService = new VoiceAlertService();
export default voiceAlertService;
