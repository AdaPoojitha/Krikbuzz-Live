import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './auth.routes.js';
import { createMatchRouter } from './match.routes.js';

export function createApiRouter({ env, moderationService, chatRateLimiter } = {}) {
  const apiRouter = Router();

  apiRouter.use(healthRoutes);
  apiRouter.use('/auth', createAuthRouter({ env }));
  apiRouter.use('/matches', createMatchRouter({ env, moderationService, chatRateLimiter }));

  // Phase 7: AI commentary (M6a) and Ask the Match (M6b)

  return apiRouter;
}
