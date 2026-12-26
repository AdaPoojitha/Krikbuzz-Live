/**
 * Pure prediction bucket & scoring rules (AccioJob M4).
 * Zero database, HTTP, or timer dependencies.
 */

export const BUCKET_ORDER = Object.freeze(['0-5', '6-10', '11+']);
export const MAX_OVERS_PER_INNINGS = 20;

/**
 * Maps total runs scored in an over (including extras from wides/no-balls)
 * into its canonical bucket string.
 */
export function determineBucket(actualRuns) {
  if (!Number.isFinite(actualRuns) || actualRuns < 0) {
    throw new Error(`Invalid actualRuns value: ${actualRuns}`);
  }
  if (actualRuns <= 5) return '0-5';
  if (actualRuns <= 10) return '6-10';
  return '11+';
}

/**
 * Scoring matrix:
 * - Exact bucket match:    10 points
 * - Adjacent bucket match:  3 points
 * - Non-adjacent bucket:    0 points
 */
export function calculatePredictionPoints(predictedBucket, actualBucket) {
  const predictedIdx = BUCKET_ORDER.indexOf(predictedBucket);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);

  if (predictedIdx === -1) {
    throw new Error(`Invalid predictedBucket: ${predictedBucket}`);
  }
  if (actualIdx === -1) {
    throw new Error(`Invalid actualBucket: ${actualBucket}`);
  }

  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/**
 * Computes the server-authoritative prediction eligibility window for a match.
 *
 * Public over numbering is 1-indexed (over 1 = legalBalls 0..5, over 2 = 6..11, ...).
 * An over is LOCKED as soon as its first delivery commits (legal, wide, OR no-ball),
 * tracked by `currentOverDelivery > 0`.
 */
export function computePredictionWindow(match) {
  if (!match || match.status !== 'live') {
    return {
      open: false,
      matchId: match?.matchId ?? null,
      cycleId: match?.cycleId ?? null,
      innings: match?.innings ?? null,
      currentOver: null,
      overStarted: false,
      eligibleOver: null,
      reason: 'MATCH_NOT_LIVE',
    };
  }

  const legalBalls = match.score?.legalBalls ?? 0;
  const currentOverDelivery = match.currentOverDelivery ?? 0;
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const overStarted = currentOverDelivery > 0;
  const eligibleOver = overStarted ? currentOver + 1 : currentOver;

  if (currentOver > MAX_OVERS_PER_INNINGS || eligibleOver > MAX_OVERS_PER_INNINGS) {
    return {
      open: false,
      matchId: match.matchId,
      cycleId: match.cycleId,
      innings: match.innings,
      currentOver: Math.min(currentOver, MAX_OVERS_PER_INNINGS),
      overStarted,
      eligibleOver: null,
      reason: 'NO_UPCOMING_OVER_IN_INNINGS',
    };
  }

  return {
    open: true,
    matchId: match.matchId,
    cycleId: match.cycleId,
    innings: match.innings,
    currentOver,
    overStarted,
    eligibleOver,
    reason: null,
  };
}
