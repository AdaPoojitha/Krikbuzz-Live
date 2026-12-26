import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './auth.routes.js';
import { createMatchRouter } from './match.routes.js';

export function createApiRouter({ env } = {}) {
  const apiRouter = Router();

  apiRouter.use(healthRoutes);
  apiRouter.use('/auth', createAuthRouter({ env }));
  apiRouter.use('/matches', createMatchRouter({ env }));

  // Phase 4: WebSocket hub (/ws?matchId=<id>&since=<seq>)
  // Phase 5+: predictions, leaderboard, chat, ask

  return apiRouter;
}
