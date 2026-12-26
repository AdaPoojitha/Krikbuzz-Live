import mongoose from 'mongoose';
import { Match, serializeMatch } from '../models/Match.js';
import { Ball, serializeBall } from '../models/Ball.js';
import {
  DEMO_MATCH_ID,
  createInitialDemoMatch,
  applyDelivery,
} from '../utils/scoringEngine.js';
import { computePredictionWindow } from '../utils/predictionScoring.js';
import { matchEventBus } from '../events/matchEvents.js';
import { AppError } from '../utils/errors.js';

// Per-match in-process serialization mutex.
// Prevents racing simulator ticks, concurrent admin /simulate calls, and
// (in Phase 4) serializes prediction acceptance against the first ball of an over.
const matchLocks = new Map();

export async function withMatchLock(matchId, taskFn) {
  const previous = matchLocks.get(matchId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  matchLocks.set(matchId, previous.then(() => current));

  await previous;
  try {
    return await taskFn();
  } finally {
    release();
    if (matchLocks.get(matchId) === current) {
      matchLocks.delete(matchId);
    }
  }
}

/**
 * Ensures the always-live `demo` match exists without ever overwriting
 * existing progress or resetting `lastSeq`.
 */
export async function ensureDemoMatch() {
  const initial = createInitialDemoMatch({ cycleNumber: 1, lastSeq: 0 });
  await Match.updateOne(
    { matchId: DEMO_MATCH_ID },
    { $setOnInsert: initial },
    { upsert: true }
  );
  const doc = await Match.findOne({ matchId: DEMO_MATCH_ID });
  return serializeMatch(doc);
}

/**
 * Commits exactly one delivery atomically inside a MongoDB transaction
 * (Ball insert + Match state/lastSeq update), and ONLY AFTER commit emits
 * the canonical post-commit event on matchEventBus.
 */
export async function simulateNextDelivery(
  matchId,
  { outcome, dismissalType, rng = Math.random, eventBus = matchEventBus } = {}
) {
  return withMatchLock(matchId, async () => {
    const session = await mongoose.startSession();
    let committedBall = null;
    let committedMatch = null;
    let committedLifecycleEvents = [];
    let prevWindow = null;
    let nextWindow = null;

    try {
      await session.withTransaction(async () => {
        const matchDoc = await Match.findOne({ matchId }).session(session);
        if (!matchDoc) {
          throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
        }

        // Convert Mongoose subdocuments to plain JS object for the pure scoring engine.
        const plainState = {
          matchId: matchDoc.matchId,
          title: matchDoc.title,
          format: matchDoc.format,
          simulated: matchDoc.simulated,
          status: matchDoc.status,
          cycleId: matchDoc.cycleId,
          cycleNumber: matchDoc.cycleNumber,
          teams: matchDoc.teams.toObject ? matchDoc.teams.toObject() : matchDoc.teams,
          innings: matchDoc.innings,
          battingTeam: matchDoc.battingTeam,
          bowlingTeam: matchDoc.bowlingTeam,
          score: matchDoc.score.toObject ? matchDoc.score.toObject() : matchDoc.score,
          innings1Summary: matchDoc.innings1Summary
            ? matchDoc.innings1Summary.toObject
              ? matchDoc.innings1Summary.toObject()
              : matchDoc.innings1Summary
            : null,
          target: matchDoc.target,
          striker: matchDoc.striker,
          nonStriker: matchDoc.nonStriker,
          currentBowler: matchDoc.currentBowler,
          nextBatterIndex: matchDoc.nextBatterIndex,
          bowlerIndex: matchDoc.bowlerIndex,
          currentOverRuns: matchDoc.currentOverRuns,
          currentOverDelivery: matchDoc.currentOverDelivery,
          batterStats: (matchDoc.batterStats || []).map((b) => (b.toObject ? b.toObject() : b)),
          bowlerStats: (matchDoc.bowlerStats || []).map((bw) => (bw.toObject ? bw.toObject() : bw)),
          result: matchDoc.result,
          lastSeq: matchDoc.lastSeq,
        };

        prevWindow = computePredictionWindow(plainState);
        const { nextState, ball, lifecycleEvents } = applyDelivery(plainState, {
          outcome,
          dismissalType,
          rng,
        });

        const [createdBall] = await Ball.create([ball], { session });

        matchDoc.set({
          title: nextState.title,
          format: nextState.format,
          simulated: nextState.simulated,
          status: nextState.status,
          cycleId: nextState.cycleId,
          cycleNumber: nextState.cycleNumber,
          innings: nextState.innings,
          battingTeam: nextState.battingTeam,
          bowlingTeam: nextState.bowlingTeam,
          score: nextState.score,
          innings1Summary: nextState.innings1Summary,
          target: nextState.target,
          striker: nextState.striker,
          nonStriker: nextState.nonStriker,
          currentBowler: nextState.currentBowler,
          nextBatterIndex: nextState.nextBatterIndex,
          bowlerIndex: nextState.bowlerIndex,
          currentOverRuns: nextState.currentOverRuns,
          currentOverDelivery: nextState.currentOverDelivery,
          batterStats: nextState.batterStats,
          bowlerStats: nextState.bowlerStats,
          result: nextState.result,
          lastSeq: nextState.lastSeq,
        });
        await matchDoc.save({ session });

        committedBall = serializeBall(createdBall);
        committedMatch = serializeMatch(matchDoc);
        committedLifecycleEvents = lifecycleEvents;
        nextWindow = computePredictionWindow(nextState);
      });
    } finally {
      await session.endSession();
    }

    // Broadcast strictly AFTER the MongoDB transaction has committed.
    eventBus.publishCommittedDelivery({
      ball: committedBall,
      match: committedMatch,
      lifecycleEvents: committedLifecycleEvents,
    });
    const windowChanged =
      !prevWindow ||
      !nextWindow ||
      prevWindow.open !== nextWindow.open ||
      prevWindow.cycleId !== nextWindow.cycleId ||
      prevWindow.innings !== nextWindow.innings ||
      prevWindow.eligibleOver !== nextWindow.eligibleOver ||
      prevWindow.overStarted !== nextWindow.overStarted;
    if (windowChanged && nextWindow) {
      eventBus.publishPredictionWindow({
        matchId: committedMatch.matchId,
        window: nextWindow,
      });
    }

    return {
      ball: committedBall,
      match: committedMatch,
      lifecycleEvents: committedLifecycleEvents,
    };
  });
}

export async function listMatches() {
  const docs = await Match.find({}).sort({ matchId: 1 });
  return docs.map(serializeMatch);
}

export async function matchExists(matchId) {
  const doc = await Match.findOne({ matchId }).select('_id').lean();
  return Boolean(doc);
}
