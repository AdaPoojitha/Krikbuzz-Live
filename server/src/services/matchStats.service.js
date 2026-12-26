import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { MAX_LEGAL_BALLS_PER_INNINGS } from '../utils/scoringEngine.js';
import { AppError } from '../utils/errors.js';

/**
 * Computes authoritative, deterministic match statistics strictly from stored
 * Match and Ball records (scoped to current cycleId and current innings).
 * Never uses an LLM for arithmetic.
 */
export async function computeMatchStats(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
  }

  const asOfSeq = match.lastSeq;
  const currentBalls = await Ball.find({
    matchId,
    cycleId: match.cycleId,
    innings: match.innings,
    seq: { $lte: asOfSeq },
  })
    .sort({ seq: 1 })
    .lean();

  const batterStats = match.batterStats || [];
  const bowlerStats = match.bowlerStats || [];

  // Top-scoring batter(s) in current innings (handles ties!)
  const maxBatterRuns = batterStats.reduce((m, b) => Math.max(m, b.runs), -1);
  const topScorers =
    maxBatterRuns >= 0 && currentBalls.length > 0
      ? batterStats.filter((b) => b.runs === maxBatterRuns)
      : [];

  // Leading wicket-taker(s) in current innings (handles ties & 0 wickets!)
  const maxWickets = bowlerStats.reduce((m, bw) => Math.max(m, bw.wickets), 0);
  const topBowlers =
    maxWickets > 0 ? bowlerStats.filter((bw) => bw.wickets === maxWickets) : [];

  // Extras & boundary counts from persistent ball records
  let totalExtras = 0;
  let wides = 0;
  let noBalls = 0;
  let fours = 0;
  let sixes = 0;
  const overMap = new Map();

  for (const b of currentBalls) {
    totalExtras += b.extras || 0;
    if (b.extraType === 'wide') wides += 1;
    if (b.extraType === 'noball') noBalls += 1;
    if (b.runsOffBat === 4) fours += 1;
    if (b.runsOffBat === 6) sixes += 1;

    const bucket = overMap.get(b.over) || { over: b.over, runs: 0, legalBalls: 0, extras: 0 };
    bucket.runs += b.totalRuns || 0;
    bucket.extras += b.extras || 0;
    if (b.legal) bucket.legalBalls += 1;
    overMap.set(b.over, bucket);
  }

  // Last completed over runs (includes extras!)
  const completedOvers = [...overMap.values()]
    .filter((o) => o.legalBalls >= 6)
    .sort((a, b) => b.over - a.over);
  const lastCompletedOver = completedOvers[0] || null;

  // Target & required run rate (innings 2 only)
  const target = match.target ?? null;
  let runsNeeded = null;
  let ballsRemaining = null;
  let requiredRunRate = null;
  if (match.innings === 2 && target !== null) {
    runsNeeded = Math.max(0, target - match.score.runs);
    ballsRemaining = Math.max(0, MAX_LEGAL_BALLS_PER_INNINGS - match.score.legalBalls);
    requiredRunRate =
      ballsRemaining > 0 ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2)) : null;
  }

  const latestBall = currentBalls[currentBalls.length - 1] || null;

  return {
    asOfSeq,
    matchId: match.matchId,
    cycleId: match.cycleId,
    cycleNumber: match.cycleNumber,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    simulated: Boolean(match.simulated),
    score: match.score,
    innings1Summary: match.innings1Summary || null,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    topScorers: topScorers.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, out: b.out })),
    topBowlers: topBowlers.map((bw) => ({
      name: bw.name,
      wickets: bw.wickets,
      runs: bw.runs,
      overs: bw.overs,
    })),
    batterStats: batterStats.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, out: b.out })),
    totalExtras,
    wides,
    noBalls,
    fours,
    sixes,
    lastCompletedOver,
    latestBall: latestBall
      ? {
          seq: latestBall.seq,
          over: latestBall.over,
          delivery: latestBall.delivery,
          batter: latestBall.batter,
          bowler: latestBall.bowler,
          runsOffBat: latestBall.runsOffBat,
          extras: latestBall.extras,
          extraType: latestBall.extraType,
          totalRuns: latestBall.totalRuns,
          wicket: latestBall.wicket,
        }
      : null,
    result: match.result || null,
    ballCountInInnings: currentBalls.length,
  };
}
