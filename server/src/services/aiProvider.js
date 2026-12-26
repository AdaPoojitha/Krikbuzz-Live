import { createGeminiService } from './gemini.service.js';
import { createOllamaService } from './ollama.service.js';

export const SUPPORTED_AI_PROVIDERS = Object.freeze(['gemini', 'ollama']);

export function normalizeProviderName(value, fallback = 'gemini') {
  const normalized = String(value || '').trim().toLowerCase();
  if (SUPPORTED_AI_PROVIDERS.includes(normalized)) return normalized;
  return fallback;
}

/**
 * Resolves independent AI providers per feature so zero-budget deployments can
 * dedicate Gemini Free Tier (500 RPD) to low-volume Moderation + Ask the Match
 * while routing high-volume Commentary batches to a local Ollama instance.
 */
export function createHybridAiProviders({
  env = {},
  geminiService,
  ollamaService,
  fetchImpl,
} = {}) {
  const commentaryProviderName = normalizeProviderName(
    env.COMMENTARY_PROVIDER ?? process.env.COMMENTARY_PROVIDER,
    'gemini'
  );
  const moderationProviderName = normalizeProviderName(
    env.MODERATION_PROVIDER ?? process.env.MODERATION_PROVIDER,
    'gemini'
  );
  const askProviderName = normalizeProviderName(
    env.ASK_PROVIDER ?? process.env.ASK_PROVIDER,
    'gemini'
  );

  const needsGemini =
    Boolean(geminiService) ||
    commentaryProviderName === 'gemini' ||
    moderationProviderName === 'gemini' ||
    askProviderName === 'gemini';

  const needsOllama =
    Boolean(ollamaService) ||
    commentaryProviderName === 'ollama' ||
    moderationProviderName === 'ollama' ||
    askProviderName === 'ollama';

  const sharedGemini = needsGemini
    ? geminiService ||
      createGeminiService({
        apiKey: env.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
        timeoutMs: env.GEMINI_TIMEOUT_MS ?? Number(process.env.GEMINI_TIMEOUT_MS || 8000),
        maxRetries: env.GEMINI_MAX_RETRIES ?? Number(process.env.GEMINI_MAX_RETRIES || 1),
      })
    : null;

  const sharedOllama = needsOllama
    ? ollamaService ||
      createOllamaService({
        baseUrl: env.OLLAMA_BASE_URL ?? process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
        model: env.OLLAMA_MODEL ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:0.5b',
        enabled:
          env.OLLAMA_ENABLED !== undefined
            ? env.OLLAMA_ENABLED
            : String(process.env.OLLAMA_ENABLED ?? 'true').toLowerCase() !== 'false',
        timeoutMs: env.OLLAMA_TIMEOUT_MS ?? Number(process.env.OLLAMA_TIMEOUT_MS || 25000),
        maxRetries: env.OLLAMA_MAX_RETRIES ?? Number(process.env.OLLAMA_MAX_RETRIES || 1),
        numCtx: env.OLLAMA_NUM_CTX ?? Number(process.env.OLLAMA_NUM_CTX || 2048),
        fetchImpl,
      })
    : null;

  function pick(name) {
    return name === 'ollama' ? sharedOllama : sharedGemini;
  }

  return {
    gemini: sharedGemini,
    ollama: sharedOllama,
    commentary: pick(commentaryProviderName),
    moderation: pick(moderationProviderName),
    ask: pick(askProviderName),
    names: {
      commentary: commentaryProviderName,
      moderation: moderationProviderName,
      ask: askProviderName,
    },
  };
}
