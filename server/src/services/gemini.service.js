import { GoogleGenAI } from '@google/genai';
import { AppError } from '../utils/errors.js';

function sanitizeAiError(err, apiKey) {
  let msg = err instanceof Error ? err.message : String(err);
  if (apiKey && msg.includes(apiKey)) {
    msg = msg.replaceAll(apiKey, '[redacted-key]');
  }
  return msg.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[redacted-key]');
}

function isRateLimitedError(err) {
  const status = err?.status ?? err?.statusCode;
  if (status === 429) return true;
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('exceeded your current quota') ||
    msg.includes('rate limit') ||
    msg.includes('quota exceeded')
  );
}

function isRetryableStatus(err) {
  if (isRateLimitedError(err)) return false; // Never immediately retry-storm a 429 quota error.
  const status = err?.status ?? err?.statusCode ?? err?.code;
  if (status === 503 || status === 504 || status === 500) return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('timeout') || msg.includes('aborted') || msg.includes('unavailable');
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
  const usage = {
    requests: 0,
    succeeded: 0,
    failed: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };

  function isConfigured() {
    return Boolean(client);
  }

  function getUsage() {
    return { ...usage };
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

        usage.requests += 1;
        const response = await withTimeout(
          client.models.generateContent({
            model,
            contents: prompt,
            config,
          }),
          timeoutMs
        );

        const meta = response?.usageMetadata;
        if (meta && typeof meta === 'object') {
          if (Number.isFinite(meta.promptTokenCount)) usage.promptTokens += meta.promptTokenCount;
          if (Number.isFinite(meta.candidatesTokenCount)) usage.outputTokens += meta.candidatesTokenCount;
          if (Number.isFinite(meta.totalTokenCount)) usage.totalTokens += meta.totalTokenCount;
        }

        const text = typeof response?.text === 'string' ? response.text : response?.text?.();
        if (!text || typeof text !== 'string') {
          usage.failed += 1;
          throw new AppError(503, 'AI service returned an empty response', {
            code: 'AI_INVALID_RESPONSE',
          });
        }
        usage.succeeded += 1;
        return text;
      } catch (err) {
        if (!(err instanceof AppError)) {
          usage.failed += 1;
        }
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
    const rateLimited = isRateLimitedError(lastErr);
    throw new AppError(503, 'AI service is temporarily unavailable', {
      code: rateLimited
        ? 'RATE_LIMITED'
        : lastErr?.code === 'AI_TIMEOUT'
          ? 'AI_TIMEOUT'
          : 'AI_UNAVAILABLE',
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
      throw new AppError(503, 'AI service returned malformed JSON', {
        code: 'AI_INVALID_RESPONSE',
        details: [{ field: 'ai', message: `Malformed JSON (${raw.length} chars)` }],
      });
    }
  }

  return {
    provider: 'gemini',
    model,
    timeoutMs,
    maxRetries,
    isConfigured,
    getUsage,
    generateText,
    generateStructuredJson,
  };
}
