import { Router } from 'express';
import {
  getMatches,
  getMatchBalls,
  postSimulateMatch,
} from '../controllers/match.controller.js';
import {
  postPrediction,
  getLeaderboard,
  getWindow,
  getMyPredictions,
} from '../controllers/prediction.controller.js';
import { createChatController } from '../controllers/chat.controller.js';
import { createAskController } from '../controllers/ask.controller.js';
import {
  createAuthenticate,
  createOptionalAuthenticate,
  requireRole,
} from '../middleware/auth.js';
import { createRollingChatRateLimiter } from '../middleware/chatRateLimit.js';
import { createGeminiService } from '../services/gemini.service.js';
import { createModerationService } from '../services/moderation.service.js';
import { createAskService } from '../services/ask.service.js';
import { defaultAiCoordinator } from '../services/aiCoordinator.js';

export function createMatchRouter({
  env,
  geminiService,
  moderationService,
  chatRateLimiter,
  askService,
  askRateLimiter,
} = {}) {
  const router = Router();
  const authenticate = createAuthenticate(() => env?.JWT_SECRET ?? process.env.JWT_SECRET);
  const optionalAuthenticate = createOptionalAuthenticate(
    () => env?.JWT_SECRET ?? process.env.JWT_SECRET
  );

  const sharedGemini =
    geminiService ||
    createGeminiService({
      apiKey: env?.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY,
      model: env?.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
      timeoutMs: env?.GEMINI_TIMEOUT_MS ?? Number(process.env.GEMINI_TIMEOUT_MS || 8000),
      maxRetries: env?.GEMINI_MAX_RETRIES ?? Number(process.env.GEMINI_MAX_RETRIES || 1),
    });

  const resolvedModeration = moderationService || createModerationService(sharedGemini);
  const resolvedChatLimiter =
    chatRateLimiter ||
    createRollingChatRateLimiter({
      maxAttempts: env?.CHAT_RATE_LIMIT_MAX ?? Number(process.env.CHAT_RATE_LIMIT_MAX || 5),
      windowMs: env?.CHAT_RATE_LIMIT_WINDOW_MS ?? Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS || 10000),
    });

  const resolvedAskService =
    askService ||
    createAskService({
      geminiService: sharedGemini,
      coordinator: defaultAiCoordinator,
    });
  const resolvedAskLimiter =
    askRateLimiter ||
    createRollingChatRateLimiter({
      maxAttempts: env?.ASK_RATE_LIMIT_MAX ?? Number(process.env.ASK_RATE_LIMIT_MAX || 15),
      windowMs: env?.ASK_RATE_LIMIT_WINDOW_MS ?? Number(process.env.ASK_RATE_LIMIT_WINDOW_MS || 60000),
    });

  const chatController = createChatController({
    moderationService: resolvedModeration,
    rateLimiter: resolvedChatLimiter,
    maxLength: env?.CHAT_MAX_LENGTH ?? Number(process.env.CHAT_MAX_LENGTH || 300),
  });

  const askController = createAskController({
    askService: resolvedAskService,
    rateLimiter: resolvedAskLimiter,
  });

  // Public read-only endpoints
  router.get('/', getMatches);
  router.get('/:id/balls', getMatchBalls);
  router.get('/:id/leaderboard', getLeaderboard);
  router.get('/:id/predictions/window', getWindow);
  router.get('/:id/chat', chatController.getChatHistory);

  // Public with optional auth + rate limit (protects Gemini quota)
  router.post('/:id/ask', optionalAuthenticate, askController.postAskMatch);

  // Authenticated fan/admin endpoints
  router.post('/:id/predictions', authenticate, postPrediction);
  router.get('/:id/predictions/me', authenticate, getMyPredictions);
  router.post('/:id/chat', authenticate, chatController.postChatMessage);

  // Admin-only simulation trigger
  router.post('/:id/simulate', authenticate, requireRole('admin'), postSimulateMatch);

  return router;
}
