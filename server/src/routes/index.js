import { Router } from 'express';
import healthRoutes from './health.routes.js';

const apiRouter = Router();

apiRouter.use(healthRoutes);

// Phase 2+: /auth, /matches
// Phase 4+: /matches/:id/predictions, /matches/:id/leaderboard
// Phase 5+: /matches/:id/chat, /matches/:id/ask

export default apiRouter;
