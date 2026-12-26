import mongoose from 'mongoose';
import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { Prediction, serializePrediction } from '../models/Prediction.js';
import { withMatchLock } from './simulation.service.js';
import {
  computePredictionWindow,
  determineBucket,
  calculatePredictionPoints,
} from '../utils/predictionScoring.js';
import { matchEventBus } from '../events/matchEvents.js';
import { AppError } from '../utils/errors.js';

/**
 * Fetches the authoritative prediction window from persisted match state.
 */
export async function getPredictionWindow(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
  }
  return computePredictionWindow(match);
}

/**
 * Submits a prediction strictly serialized via `withMatchLock(matchId)` so
 * acceptance can NEVER race with the first delivery (including wide/no-ball) of an over.
 */
export async function submitPrediction({ userId, matchId, innings, over, bucket }) {
  return withMatchLock(matchId, async () => {
    const match = await Match.findOne({ matchId }).lean();
    if (!match) {
      throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
    }

    const window = computePredictionWindow(match);
    if (!window.open) {
      throw new AppError(409, 'Predictions are closed for this innings', {
        code: 'OVER_LOCKED',
      });
    }

    if (innings !== window.innings) {
      const message =
        innings < window.innings
          ? `Innings ${innings} is already completed and locked`
          : `Innings ${innings} is not open for predictions yet`;
      const status = innings < window.innings ? 409 : 400;
      const code = innings < window.innings ? 'OVER_LOCKED' : 'INVALID_INNINGS';
      throw new AppError(status, message, { code });
    }

    if (over < window.eligibleOver) {
      throw new AppError(
        409,
        `Over ${over} is already locked for predictions`,
        { code: 'OVER_LOCKED' }
      );
    }

    if (over > window.eligibleOver) {
      throw new AppError(
        400,
        `Only the next eligible over (${window.eligibleOver}) is open for predictions`,
        { code: 'OVER_NOT_YET_OPEN' }
      );
    }

    try {
      const created = await Prediction.create({
        userId,
        matchId,
        cycleId: window.cycleId,
        innings: window.innings,
        over: window.eligibleOver,
        bucket,
        status: 'pending',
        points: 0,
      });

      return {
        prediction: serializePrediction(created),
        window,
      };
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(
          409,
          'You have already submitted a prediction for this over',
          { code: 'DUPLICATE_PREDICTION' }
        );
      }
      throw err;
    }
  });
}

/**
 * Computes the cumulative leaderboard across settled predictions for a public matchId.
 * Tie-break order (deterministic):
 *   1. points DESC
 *   2. correctPredictions DESC
 *   3. totalPredictions DESC
 *   4. userId ASC
 *
 * Exposes ONLY rank, userId, name, points, totalPredictions, correctPredictions.
 * Never exposes email or passwordHash.
 */
export async function getMatchLeaderboard(matchId) {
  const exists = await Match.findOne({ matchId }).select('_id').lean();
  if (!exists) {
    throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
  }

  const rows = await Prediction.aggregate([
    { $match: { matchId, status: 'settled' } },
    {
      $group: {
        _id: '$userId',
        points: { $sum: '$points' },
        totalPredictions: { $sum: 1 },
        correctPredictions: {
          $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] },
        },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        pipeline: [{ $project: { _id: 1, name: 1 } }],
        as: 'user',
      },
    },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id' },
        name: { $ifNull: [{ $arrayElemAt: ['$user.name', 0] }, 'Unknown Fan'] },
        points: 1,
        totalPredictions: 1,
        correctPredictions: 1,
      },
    },
    {
      $sort: {
        points: -1,
        correctPredictions: -1,
        totalPredictions: -1,
        userId: 1,
      },
    },
  ]);

  return rows.map((row, index) => ({
    rank: index + 1,
    userId: row.userId,
    name: row.name,
    points: row.points,
    totalPredictions: row.totalPredictions,
    correctPredictions: row.correctPredictions,
  }));
}

/**
 * Returns the authenticated user's recent predictions + current prediction window.
 */
export async function getUserPredictions({ userId, matchId, limit = 15 }) {
  const window = await getPredictionWindow(matchId);
  const docs = await Prediction.find({ userId, matchId })
    .sort({ createdAt: -1 })
    .limit(Math.min(50, Math.max(1, limit)))
    .lean();

  return {
    window,
    predictions: docs.map(serializePrediction),
  };
}

/**
 * Idempotently settles all pending predictions for a completed over using
 * persistent ball records (including ALL extras from wides/no-balls).
 * Conditional `{ _id, status: 'pending' }` guarantees zero double-scoring.
 */
export async function settleOverPredictions({
  matchId,
  cycleId,
  innings,
  over,
  eventBus = matchEventBus,
}) {
  const pending = await Prediction.find({
    matchId,
    cycleId,
    innings,
    over,
    status: 'pending',
  }).lean();

  if (pending.length === 0) {
    return { settledCount: 0, actualRuns: null, actualBucket: null };
  }

  // Derive authoritative over total strictly from persisted Ball records (includes extras).
  const overBalls = await Ball.find({ matchId, cycleId, innings, over })
    .select('totalRuns legal')
    .lean();

  const legalCount = overBalls.filter((b) => b.legal).length;
  if (legalCount < 6) {
    // Incomplete over: do not settle as completed!
    return { settledCount: 0, actualRuns: null, actualBucket: null };
  }

  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualBucket = determineBucket(actualRuns);
  const settledAt = new Date();
  let settledCount = 0;

  for (const pred of pending) {
    const points = calculatePredictionPoints(pred.bucket, actualBucket);
    const updateRes = await Prediction.updateOne(
      { _id: pred._id, status: 'pending' },
      {
        $set: {
          status: 'settled',
          actualRuns,
          actualBucket,
          points,
          settledAt,
        },
      }
    );
    if (updateRes.modifiedCount === 1) {
      settledCount += 1;
    }
  }

  if (settledCount > 0 && eventBus) {
    const leaderboard = await getMatchLeaderboard(matchId);
    eventBus.publishLeaderboardUpdate({ matchId, leaderboard });
  }

  return { settledCount, actualRuns, actualBucket };
}

/**
 * Voids pending predictions for an ended innings/cycle that cannot be completed
 * (incomplete final over or unplayed future overs).
 * Order-independent: if an over actually reached 6 legal balls, settles it
 * instead of voiding it so concurrent over_completed/innings_completed never race.
 * Isolated policy for easy adjustment.
 */
export async function voidPendingPredictions({
  matchId,
  cycleId,
  innings,
  eventBus = matchEventBus,
}) {
  const filter = { matchId, cycleId, status: 'pending' };
  if (innings !== undefined) {
    filter.innings = innings;
  }

  const groups = await Prediction.aggregate([
    { $match: filter },
    {
      $group: {
        _id: { cycleId: '$cycleId', innings: '$innings', over: '$over' },
      },
    },
  ]);

  let settledCount = 0;
  let voidedCount = 0;

  for (const g of groups) {
    const overBalls = await Ball.find({
      matchId,
      cycleId: g._id.cycleId,
      innings: g._id.innings,
      over: g._id.over,
    })
      .select('legal')
      .lean();
    const legalCount = overBalls.filter((b) => b.legal).length;

    if (legalCount >= 6) {
      const settled = await settleOverPredictions({
        matchId,
        cycleId: g._id.cycleId,
        innings: g._id.innings,
        over: g._id.over,
        eventBus: null,
      });
      settledCount += settled.settledCount;
    } else {
      const res = await Prediction.updateMany(
        {
          matchId,
          cycleId: g._id.cycleId,
          innings: g._id.innings,
          over: g._id.over,
          status: 'pending',
        },
        {
          $set: {
            status: 'void',
            points: 0,
            actualRuns: null,
            actualBucket: null,
            settledAt: new Date(),
          },
        }
      );
      voidedCount += res.modifiedCount;
    }
  }

  if ((settledCount > 0 || voidedCount > 0) && eventBus) {
    const leaderboard = await getMatchLeaderboard(matchId);
    eventBus.publishLeaderboardUpdate({ matchId, leaderboard });
  }

  return { settledCount, voidedCount };
}

/**
 * Recovers any unsettled completed overs (or voids abandoned windows) after a restart.
 */
export async function recoverPendingPredictions(matchId, { eventBus = matchEventBus } = {}) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) return { settledTotal: 0, voidedTotal: 0 };

  const groups = await Prediction.aggregate([
    { $match: { matchId, status: 'pending' } },
    {
      $group: {
        _id: { cycleId: '$cycleId', innings: '$innings', over: '$over' },
      },
    },
  ]);

  let settledTotal = 0;
  let voidedTotal = 0;

  for (const g of groups) {
    const { cycleId, innings, over } = g._id;
    const overBalls = await Ball.find({ matchId, cycleId, innings, over })
      .select('totalRuns legal')
      .lean();
    const legalCount = overBalls.filter((b) => b.legal).length;

    const isOldCycle = cycleId !== match.cycleId;
    const isOldInnings = !isOldCycle && innings < match.innings;

    if (legalCount >= 6) {
      const { settledCount } = await settleOverPredictions({
        matchId,
        cycleId,
        innings,
        over,
        eventBus: null,
      });
      settledTotal += settledCount;
    } else if (isOldCycle || isOldInnings) {
      const res = await Prediction.updateMany(
        { matchId, cycleId, innings, over, status: 'pending' },
        {
          $set: {
            status: 'void',
            points: 0,
            actualRuns: null,
            actualBucket: null,
            settledAt: new Date(),
          },
        }
      );
      voidedTotal += res.modifiedCount;
    }
  }

  if ((settledTotal > 0 || voidedTotal > 0) && eventBus) {
    const leaderboard = await getMatchLeaderboard(matchId);
    eventBus.publishLeaderboardUpdate({ matchId, leaderboard });
  }

  return { settledTotal, voidedTotal };
}

/**
 * Registers non-blocking async settlement handlers on `matchEventBus`.
 * Uses `setImmediate` so committed ball WebSocket broadcast is NEVER delayed.
 */
export function attachPredictionLifecycleListeners(eventBus = matchEventBus) {
  const onOverCompleted = (evt) => {
    setImmediate(() => {
      settleOverPredictions({
        matchId: evt.matchId,
        cycleId: evt.cycleId,
        innings: evt.innings,
        over: evt.over,
        eventBus,
      }).catch((err) => {
        console.error('[predictions] Over settlement error:', err?.message || err);
      });
    });
  };

  const onInningsCompleted = (evt) => {
    setImmediate(() => {
      voidPendingPredictions({
        matchId: evt.matchId,
        cycleId: evt.cycleId,
        innings: evt.innings,
        eventBus,
      }).catch((err) => {
        console.error('[predictions] Innings void sweep error:', err?.message || err);
      });
    });
  };

  const onMatchCompleted = (evt) => {
    setImmediate(() => {
      voidPendingPredictions({
        matchId: evt.matchId,
        cycleId: evt.cycleId,
        eventBus,
      }).catch((err) => {
        console.error('[predictions] Cycle void sweep error:', err?.message || err);
      });
    });
  };

  eventBus.on('over_completed', onOverCompleted);
  eventBus.on('innings_completed', onInningsCompleted);
  eventBus.on('match_completed', onMatchCompleted);

  return () => {
    eventBus.off('over_completed', onOverCompleted);
    eventBus.off('innings_completed', onInningsCompleted);
    eventBus.off('match_completed', onMatchCompleted);
  };
}
