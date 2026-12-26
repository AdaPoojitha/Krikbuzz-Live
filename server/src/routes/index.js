import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './auth.routes.js';
import { createMatchRouter } from './match.routes.js';

export function createApiRouter({
  env,
  geminiService,
  ollamaService,
  aiProviders,
  moderationService,
  chatRateLimiter,
  askService,
  askRateLimiter,
} = {}) {
  const apiRouter = Router();

  apiRouter.use(healthRoutes);
  apiRouter.use('/auth', createAuthRouter({ env }));
  apiRouter.use(
    '/matches',
    createMatchRouter({
      env,
      geminiService,
      ollamaService,
      aiProviders,
      moderationService,
      chatRateLimiter,
      askService,
      askRateLimiter,
    })
  );

  return apiRouter;
}
