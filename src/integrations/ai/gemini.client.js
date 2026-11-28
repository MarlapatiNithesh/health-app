/**
 * GeminiClient — integration layer for Google Gemini API.
 *
 * Responsibilities:
 *  - generateContent: text-only completion requests.
 *  - transcribeImage: multimodal OCR for image buffers.
 *
 * All network I/O for Gemini lives here. Services call this client;
 * they do NOT construct fetch() calls themselves.
 */
import { logger } from '../../logger.js';

const DEFAULT_TIMEOUT_MS = 25_000;
const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiClient {
  /**
   * @param {object} opts
   * @param {string} [opts.apiKey]      - Gemini API key (defaults to GEMINI_API_KEY env var)
   * @param {string} [opts.model]       - Model name (defaults to GEMINI_MODEL env var)
   * @param {string} [opts.baseUrl]     - Base URL (defaults to GEMINI_BASE_URL env var)
   * @param {number} [opts.timeoutMs]   - Request timeout in ms
   */
  constructor({
    apiKey = process.env.GEMINI_API_KEY || '',
    model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
    baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = parseInt(process.env.GEMINI_TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS), 10),
  } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  /** Build the endpoint URL for a given model and action. */
  #url(model, action = 'generateContent') {
    const modelsPrefix = this.baseUrl.endsWith('/models') ? this.baseUrl : `${this.baseUrl}/models`;
    return `${modelsPrefix}/${model}:${action}?key=${this.apiKey}`;
  }

  /**
   * Send a generateContent request to Gemini.
   * Retries automatically on 503/429 using the fallback model.
   *
   * @param {object[]} contents  - Gemini `contents` array
   * @param {string}   [systemInstruction] - Optional system prompt text
   * @returns {Promise<string>}  - Extracted text from first candidate
   */
  async generateContent(contents, systemInstruction = '', generationConfig = null) {
    if (!this.apiKey) return '';

    const body = { contents };
    if (systemInstruction) {
      body.system_instruction = { parts: [{ text: systemInstruction }] };
    }
    if (generationConfig) {
      body.generationConfig = generationConfig;
    }

    let response = await this.#fetchWithTimeout(this.#url(this.model), body);

    // Auto-fallback on overload / quota
    if (!response.ok && (response.status === 503 || response.status === 429)) {
      logger.warn('Gemini primary model busy, falling back', {
        status: response.status,
        fallback: FALLBACK_MODEL,
      });
      response = await this.#fetchWithTimeout(this.#url(FALLBACK_MODEL), body);
    }

    if (!response.ok) {
      logger.warn('Gemini API error', { status: response.status, model: this.model });
      return '';
    }

    const data = await response.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  /**
   * Transcribe all visible text in an image buffer using Gemini Vision.
   *
   * @param {Buffer} buffer   - Raw image bytes
   * @param {string} mimeType - MIME type (e.g. 'image/jpeg')
   * @returns {Promise<string>} - Extracted OCR text, or '' on failure
   */
  async transcribeImage(buffer, mimeType) {
    if (!this.apiKey || !buffer?.length) return '';

    const b64 = buffer.toString('base64');
    const contents = [{
      parts: [
        { inline_data: { mime_type: mimeType, data: b64 } },
        {
          text: 'Transcribe all visible text in this document accurately, '
              + 'preserving clinical sections, findings, medications, and diagnoses.',
        },
      ],
    }];

    try {
      return await this.generateContent(contents, '', {
        temperature: 0.1,
        maxOutputTokens: 2048,
      });
    } catch (err) {
      logger.warn('GeminiClient.transcribeImage failed', { error: err.message });
      return '';
    }
  }

  /**
   * Analyze food photo using Gemini Vision to recognize dishes, portion sizes, and calculate nutritional macros.
   *
   * @param {Buffer} buffer   - Raw image bytes of food
   * @param {string} [mimeType='image/jpeg'] - MIME type
   * @returns {Promise<object|null>} - Parsed nutrition & dish breakdown
   */
  async analyzeFoodImage(buffer, mimeType = 'image/jpeg') {
    if (!this.apiKey || !buffer?.length) return null;

    const b64 = buffer.toString('base64');
    const prompt = `You are an expert clinical nutrition AI and computer vision model.
Analyze this photo of a food plate, dish, or meal.
1. Identify the dish name and the individual foods/ingredients visible on the plate.
2. Estimate the serving size and weight of each component in grams.
3. Calculate total calories (kcal), protein (g), carbohydrates (g), fat (g), fiber (g), sugar (g), sodium (mg), and glycemic index (0-110).
4. Identify any common allergens present (e.g. dairy, gluten, peanuts, shellfish, soy, eggs, tree nuts).
5. Output ONLY a valid JSON object in this exact schema with NO markdown fences:
{
  "productName": "Grilled Chicken & Quinoa Plate",
  "calories": 580,
  "proteinG": 46,
  "carbsG": 32,
  "fatG": 20,
  "fiberG": 6,
  "sugarG": 2,
  "sodiumMg": 360,
  "glycemicIndex": 32,
  "confidence": 0.95,
  "items": [
    { "name": "Grilled Chicken Breast", "grams": 180 },
    { "name": "Cooked Quinoa", "grams": 120 },
    { "name": "Steamed Asparagus", "grams": 80 }
  ],
  "allergens": []
}`;

    const contents = [{
      parts: [
        { inline_data: { mime_type: mimeType, data: b64 } },
        { text: prompt },
      ],
    }];

    try {
      const raw = await this.generateContent(contents, '', {
        temperature: 0.1,
        maxOutputTokens: 1024,
      });
      if (!raw) return null;
      const clean = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(clean);
      if (parsed && typeof parsed.calories === 'number') {
        return parsed;
      }
      return null;
    } catch (err) {
      logger.warn('GeminiClient.analyzeFoodImage failed, falling back', { error: err.message });
      return null;
    }
  }

  /**
   * Generate vector embedding for text using Google Gemini text-embedding-004.
   * Returns array of 768 floats.
   */
  async embedContent(text) {
    if (!this.apiKey || !text) return new Array(768).fill(0.01);
    try {
      const modelsPrefix = this.baseUrl.endsWith('/models') ? this.baseUrl : `${this.baseUrl}/models`;
      const url = `${modelsPrefix}/text-embedding-004:embedContent?key=${this.apiKey}`;
      const body = {
        model: 'models/text-embedding-004',
        content: { parts: [{ text: String(text).slice(0, 2048) }] },
      };
      const res = await this.#fetchWithTimeout(url, body);
      if (res.ok) {
        const data = await res.json();
        const values = data?.embedding?.values;
        if (Array.isArray(values) && values.length === 768) {
          return values;
        }
      }
    } catch (err) {
      logger.warn('GeminiClient.embedContent fallback', { error: err.message });
    }
    return new Array(768).fill(0.01);
  }

  /** Internal: fetch with AbortController timeout. */
  async #fetchWithTimeout(url, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Singleton for convenience — used by DocumentProcessorService */
export const globalGeminiClient = new GeminiClient();
