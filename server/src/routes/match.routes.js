import { Router } from 'express';
import {
  getMatches,
  getMatchBalls,
  postSimulateMatch,
} from '../controllers/match.controller.js';
import { createAuthenticate, requireRole } from '../middleware/auth.js';

export function createMatchRouter({ env }) {
  const router = Router();
  const authenticate = createAuthenticate(() => env?.JWT_SECRET ?? process.env.JWT_SECRET);

  // Public read-only endpoints
  router.get('/', getMatches);
  router.get('/:id/balls', getMatchBalls);

  // Admin-only simulation trigger
  router.post('/:id/simulate', authenticate, requireRole('admin'), postSimulateMatch);

  return router;
}
