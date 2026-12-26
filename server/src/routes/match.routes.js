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
import { createAuthenticate, requireRole } from '../middleware/auth.js';

export function createMatchRouter({ env }) {
  const router = Router();
  const authenticate = createAuthenticate(() => env?.JWT_SECRET ?? process.env.JWT_SECRET);

  // Public read-only endpoints
  router.get('/', getMatches);
  router.get('/:id/balls', getMatchBalls);
  router.get('/:id/leaderboard', getLeaderboard);
  router.get('/:id/predictions/window', getWindow);

  // Authenticated fan/admin endpoints
  router.post('/:id/predictions', authenticate, postPrediction);
  router.get('/:id/predictions/me', authenticate, getMyPredictions);

  // Admin-only simulation trigger
  router.post('/:id/simulate', authenticate, requireRole('admin'), postSimulateMatch);

  return router;
}
