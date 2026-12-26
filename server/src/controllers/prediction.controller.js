import { z } from 'zod';
import { PREDICTION_BUCKETS } from '../models/Prediction.js';
import {
  submitPrediction,
  getMatchLeaderboard,
  getPredictionWindow,
  getUserPredictions,
} from '../services/prediction.service.js';
import { AppError } from '../utils/errors.js';

// Unknown fields (userId, cycleId, points, status) are stripped by default.
const predictionBodySchema = z.object({
  innings: z.number({ error: 'innings must be 1 or 2' }).int().min(1).max(2),
  over: z.number({ error: 'over must be an integer between 1 and 20' }).int().min(1).max(20),
  bucket: z.enum(PREDICTION_BUCKETS, {
    error: 'bucket must be one of "0-5", "6-10", or "11+"',
  }),
});

export async function postPrediction(req, res, next) {
  try {
    const matchId = req.params.id;
    const parsed = predictionBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid prediction payload';
      throw new AppError(400, msg, { code: 'VALIDATION_ERROR' });
    }

    const result = await submitPrediction({
      userId: req.user.id,
      matchId,
      innings: parsed.data.innings,
      over: parsed.data.over,
      bucket: parsed.data.bucket,
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getLeaderboard(req, res, next) {
  try {
    const matchId = req.params.id;
    const leaderboard = await getMatchLeaderboard(matchId);
    res.status(200).json({ matchId, leaderboard });
  } catch (err) {
    next(err);
  }
}

export async function getWindow(req, res, next) {
  try {
    const matchId = req.params.id;
    const window = await getPredictionWindow(matchId);
    res.status(200).json({ matchId, window });
  } catch (err) {
    next(err);
  }
}

export async function getMyPredictions(req, res, next) {
  try {
    const matchId = req.params.id;
    const result = await getUserPredictions({ userId: req.user.id, matchId });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
