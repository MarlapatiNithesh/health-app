/**
 * Voice Alert & Speech Action Service (FitSure Mobile)
 * Provides two-way interactive voice reminders for medicines, meals, and emergencies:
 * 1. Gentle earcon sound generation (Web Audio API)
 * 2. Elder-friendly spoken voice announcements (SpeechSynthesis TTS)
 * 3. 8-second speech recognition listening window (SpeechRecognition STT)
 * 4. Automatic voice command parsing (Taken -> auto-logs dose in care plan)
 */

class VoiceAlertService {
  constructor() {
    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
    this.speechSynthesis = typeof window !== 'undefined' ? window.speechSynthesis : null;
    this.listenTimer = null;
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
      // Gentle rising melodic arpeggio: C5 (523Hz) -> E5 (659Hz) -> G5 (784Hz)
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
      // Warm chord: A4 (440Hz) + C#5 (554Hz) -> E5 (659Hz)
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
      // Pulsed alarm siren (880Hz / 587Hz)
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

  // ── 2. Speech Synthesis (TTS) ──────────────────────────────────────────────

  speak(text, { rate = 0.92, pitch = 1.05, onEnd = null } = {}) {
    if (!this.speechSynthesis || typeof window === 'undefined') {
      if (onEnd) onEnd();
      return;
    }

    try {
      this.speechSynthesis.cancel(); // Stop any pending speech

      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.rate = rate; // slightly measured for elder clarity
      utterance.pitch = pitch;

      // Select warm natural voice if available
      const voices = this.speechSynthesis.getVoices?.() || [];
      const indianVoice = voices.find((v) => /en-IN|hi-IN|India/i.test(v.lang || v.name));
      const englishVoice = voices.find((v) => /Natural|Google|Samantha|en-US|en-GB/i.test(v.name));
      if (indianVoice) utterance.voice = indianVoice;
      else if (englishVoice) utterance.voice = englishVoice;

      if (onEnd) {
        utterance.onend = onEnd;
        utterance.onerror = onEnd;
      }

      this.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn('Speech synthesis failed:', e);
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

  startListening({ onTranscript, onCommand, onTimeout, onError, timeoutSeconds = 8 }) {
    if (!this.isSpeechRecognitionSupported()) {
      onError?.(new Error('Speech recognition not supported in this browser.'));
      return;
    }

    this.stopListening();

    try {
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = 'en-IN'; // Default to Indian English / bilingual friendly

      this.isListening = true;

      // 8-second automatic listening timeout
      this.listenTimer = setTimeout(() => {
        this.stopListening();
        onTimeout?.();
      }, timeoutSeconds * 1000);

      this.recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }

        const cleaned = transcript.trim().toLowerCase();
        onTranscript?.(cleaned);

        // Check if final command recognized
        const command = this.parseCommand(cleaned);
        if (command) {
          this.stopListening();
          onCommand?.(command, cleaned);
        }
      };

      this.recognition.onerror = (err) => {
        console.debug('Speech recognition error:', err);
        onError?.(err);
      };

      this.recognition.onend = () => {
        this.isListening = false;
      };

      this.recognition.start();
    } catch (err) {
      console.warn('Speech recognition start failed:', err);
      onError?.(err);
    }
  }

  stopListening() {
    if (this.listenTimer) {
      clearTimeout(this.listenTimer);
      this.listenTimer = null;
    }
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch {}
      this.recognition = null;
    }
    this.isListening = false;
  }

  // ── 4. Natural Language Voice Command Classifier ───────────────────────────

  parseCommand(text = '') {
    const t = text.toLowerCase().trim();

    // Mark as Taken patterns
    if (/\b(taken|take|took|took it|done|yes|already taken|had it|finished|marked)\b/i.test(t)) {
      return 'TAKE';
    }

    // Snooze / Later patterns
    if (/\b(snooze|later|remind me later|10 minutes|15 minutes|wait|after some time|remind later)\b/i.test(t)) {
      return 'SNOOZE';
    }

    // Skip patterns
    if (/\b(skip|not today|skip it|cancel|stopped)\b/i.test(t)) {
      return 'SKIP';
    }

    // Emergency / Guardian SOS patterns
    if (/\b(help|emergency|call guardian|doctor|sos|call family|chest pain)\b/i.test(t)) {
      return 'SOS';
    }

    return null;
  }
}

export const voiceAlertService = new VoiceAlertService();
export default voiceAlertService;
