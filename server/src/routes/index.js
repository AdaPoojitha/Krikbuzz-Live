import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './auth.routes.js';

export function createApiRouter({ env } = {}) {
  const apiRouter = Router();

  apiRouter.use(healthRoutes);
  apiRouter.use('/auth', createAuthRouter({ env }));

  // Phase 3+: /matches, /matches/:id/balls, /matches/:id/simulate (admin only)
  // Phase 4+: /matches/:id/predictions, /matches/:id/leaderboard
  // Phase 5+: /matches/:id/chat, /matches/:id/ask

  return apiRouter;
}
