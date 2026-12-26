import { GoogleGenAI } from '@google/genai';
import { AppError } from '../utils/errors.js';

function sanitizeAiError(err, apiKey) {
  let msg = err instanceof Error ? err.message : String(err);
  if (apiKey && msg.includes(apiKey)) {
    msg = msg.replaceAll(apiKey, '[redacted-key]');
  }
  return msg.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[redacted-key]');
}

function isRetryableStatus(err) {
  const status = err?.status ?? err?.statusCode ?? err?.code;
  if (status === 429 || status === 503 || status === 504 || status === 500) return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('timeout') || msg.includes('aborted') || msg.includes('unavailable') || msg.includes('rate');
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Gemini request timed out after ${timeoutMs}ms`);
      err.code = 'AI_TIMEOUT';
      reject(err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Shared reusable Gemini AI client service (server-side only).
 * Never logs API keys or raw credentials.
 */
export function createGeminiService({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  timeoutMs = 8000,
  maxRetries = 1,
} = {}) {
  const client = apiKey ? new GoogleGenAI({ apiKey }) : null;

  function isConfigured() {
    return Boolean(client);
  }

  async function generateText({
    prompt,
    systemInstruction,
    temperature = 0,
    maxOutputTokens = 128,
    responseMimeType,
    responseSchema,
  }) {
    if (!client) {
      throw new AppError(503, 'AI service is not configured on this server', {
        code: 'AI_UNAVAILABLE',
      });
    }

    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const config = {
          temperature,
          maxOutputTokens,
        };
        if (systemInstruction) config.systemInstruction = systemInstruction;
        if (responseMimeType) config.responseMimeType = responseMimeType;
        if (responseSchema) config.responseSchema = responseSchema;

        const response = await withTimeout(
          client.models.generateContent({
            model,
            contents: prompt,
            config,
          }),
          timeoutMs
        );

        const text = typeof response?.text === 'string' ? response.text : response?.text?.();
        if (!text || typeof text !== 'string') {
          throw new AppError(503, 'AI service returned an empty response', {
            code: 'AI_INVALID_RESPONSE',
          });
        }
        return text;
      } catch (err) {
        lastErr = err;
        if (attempt < maxRetries && isRetryableStatus(err)) {
          const backoffMs = 250 * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }
        break;
      }
    }

    const sanitized = sanitizeAiError(lastErr, apiKey);
    throw new AppError(503, 'AI moderation service is temporarily unavailable', {
      code: lastErr?.code === 'AI_TIMEOUT' ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE',
      details: [{ field: 'ai', message: sanitized.slice(0, 120) }],
    });
  }

  async function generateStructuredJson(options) {
    const raw = await generateText({
      ...options,
      responseMimeType: 'application/json',
    });

    try {
      return JSON.parse(raw);
    } catch {
      throw new AppError(503, 'AI moderation returned malformed JSON', {
        code: 'AI_INVALID_RESPONSE',
      });
    }
  }

  return {
    model,
    timeoutMs,
    maxRetries,
    isConfigured,
    generateText,
    generateStructuredJson,
  };
}
