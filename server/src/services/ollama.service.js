import { AppError } from '../utils/errors.js';

function normalizeBaseUrl(rawUrl) {
  return String(rawUrl || '').trim().replace(/\/+$/, '');
}

function isValidHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeErrorMessage(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[redacted-key]').slice(0, 140);
}

function isRetryableFailure(err) {
  if (err?.status === 429 || err?.code === 'RATE_LIMITED') return false;
  if (err?.name === 'AbortError' || err?.code === 'AI_TIMEOUT') return true;
  if (typeof err?.status === 'number' && err.status >= 500) return true;
  return false;
}

/**
 * Local/self-hosted Ollama AI client implementing the exact same contract
 * as `createGeminiService`.
 *
 * Uses native Node.js 22 fetch against POST <baseUrl>/api/chat with
 * `stream: false` and JSON schema structured outputs (`format`).
 * Never silently falls back to hardcoded commentary.
 */
export function createOllamaService({
  baseUrl = 'http://127.0.0.1:11434',
  model = 'qwen2.5:0.5b',
  enabled = true,
  timeoutMs = 25000,
  maxRetries = 1,
  numCtx = 2048,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedUrl = normalizeBaseUrl(baseUrl);
  const configuredModel = String(model || '').trim();
  const validConfig = Boolean(enabled) && isValidHttpUrl(normalizedUrl) && configuredModel.length > 0;

  const usage = {
    requests: 0,
    succeeded: 0,
    failed: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    totalDurationMs: 0,
    evalDurationMs: 0,
  };

  function isConfigured() {
    return validConfig && typeof fetchImpl === 'function';
  }

  function getUsage() {
    const tokensPerSec =
      usage.evalDurationMs > 0
        ? Number(((usage.outputTokens / usage.evalDurationMs) * 1000).toFixed(2))
        : 0;
    return { ...usage, tokensPerSec };
  }

  async function generateText({
    prompt,
    systemInstruction,
    temperature = 0,
    maxOutputTokens = 256,
    responseMimeType,
    responseSchema,
  }) {
    if (!isConfigured()) {
      throw new AppError(503, 'Local AI provider (Ollama) is not configured on this server', {
        code: 'AI_UNAVAILABLE',
      });
    }

    const messages = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const body = {
      model: configuredModel,
      messages,
      stream: false,
      options: {
        temperature,
        num_predict: maxOutputTokens,
        num_ctx: numCtx,
      },
    };

    if (responseSchema && typeof responseSchema === 'object') {
      body.format = responseSchema;
    } else if (responseMimeType === 'application/json') {
      body.format = 'json';
    }

    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      const reqStart = Date.now();
      try {
        usage.requests += 1;
        const response = await fetchImpl(`${normalizedUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        usage.totalDurationMs += Date.now() - reqStart;

        if (!response.ok) {
          const status = response.status;
          const errText = await response.text().catch(() => '');
          const err = new Error(`Ollama HTTP ${status}: ${errText.slice(0, 120)}`);
          err.status = status;
          if (status === 429) err.code = 'RATE_LIMITED';
          throw err;
        }

        const data = await response.json();
        const promptTok = Number(data?.prompt_eval_count || 0);
        const evalTok = Number(data?.eval_count || 0);
        const evalDurNs = Number(data?.eval_duration || 0);

        if (Number.isFinite(promptTok) && promptTok > 0) usage.promptTokens += promptTok;
        if (Number.isFinite(evalTok) && evalTok > 0) usage.outputTokens += evalTok;
        usage.totalTokens = usage.promptTokens + usage.outputTokens;
        if (Number.isFinite(evalDurNs) && evalDurNs > 0) {
          usage.evalDurationMs += evalDurNs / 1e6;
        }

        const content = data?.message?.content;
        if (!content || typeof content !== 'string') {
          usage.failed += 1;
          throw new AppError(503, 'AI service returned an empty response', {
            code: 'AI_INVALID_RESPONSE',
          });
        }

        usage.succeeded += 1;
        return content;
      } catch (err) {
        if (!(err instanceof AppError)) {
          usage.failed += 1;
        }
        if (err?.name === 'AbortError') {
          const timeoutErr = new Error(`Ollama request timed out after ${timeoutMs}ms`);
          timeoutErr.code = 'AI_TIMEOUT';
          timeoutErr.name = 'AbortError';
          lastErr = timeoutErr;
        } else {
          lastErr = err;
        }

        if (attempt < maxRetries && isRetryableFailure(lastErr)) {
          const backoffMs = 250 * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }

    if (lastErr instanceof AppError) {
      throw lastErr;
    }

    const code =
      lastErr?.code === 'RATE_LIMITED' || lastErr?.status === 429
        ? 'RATE_LIMITED'
        : lastErr?.code === 'AI_TIMEOUT' || lastErr?.name === 'AbortError'
          ? 'AI_TIMEOUT'
          : 'AI_UNAVAILABLE';

    throw new AppError(503, 'AI service is temporarily unavailable', {
      code,
      details: [{ field: 'ai', message: sanitizeErrorMessage(lastErr) }],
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
    provider: 'ollama',
    baseUrl: normalizedUrl,
    model: configuredModel,
    timeoutMs,
    maxRetries,
    numCtx,
    isConfigured,
    getUsage,
    generateText,
    generateStructuredJson,
  };
}
