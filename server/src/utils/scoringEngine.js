/**
 * Pure, deterministic T20 cricket scoring engine.
 * Zero database, HTTP, or timer dependencies so every rule is unit-testable.
 *
 * Simplified simulation rules (documented for interview transparency):
 * - Wides: +1 extra, illegal delivery (does not increment legal balls or batter balls faced).
 * - No-balls: +1 extra (no free-hit rule in v1), illegal delivery (does not increment legal balls).
 * - Dismissals subset: bowled, caught, lbw (credited to bowler) and run out (not credited to bowler).
 * - Run outs dismiss the striker in this simplified model.
 * - Bowlers rotate every completed over (cycling through the bowling team's 5 designated bowlers).
 */

export const MAX_LEGAL_BALLS_PER_INNINGS = 120; // 20 overs * 6 legal balls
export const MAX_WICKETS_PER_INNINGS = 10;
export const DEMO_MATCH_ID = 'demo';

// Illustrative simulated rosters clearly labeled as simulated cricket.
export const DEMO_TEAMS = Object.freeze({
  home: {
    name: 'India',
    shortName: 'IND',
    players: [
      'R. Sharma (Sim)',
      'Y. Jaiswal (Sim)',
      'V. Kohli (Sim)',
      'S. Yadav (Sim)',
      'R. Pant (Sim)',
      'H. Pandya (Sim)',
      'R. Jadeja (Sim)',
      'A. Patel (Sim)',
      'J. Bumrah (Sim)',
      'A. Singh (Sim)',
      'K. Yadav (Sim)',
    ],
  },
  away: {
    name: 'Australia',
    shortName: 'AUS',
    players: [
      'T. Head (Sim)',
      'M. Marsh (Sim)',
      'G. Maxwell (Sim)',
      'M. Stoinis (Sim)',
      'T. David (Sim)',
      'J. Inglis (Sim)',
      'P. Cummins (Sim)',
      'M. Starc (Sim)',
      'A. Zampa (Sim)',
      'J. Hazlewood (Sim)',
      'N. Ellis (Sim)',
    ],
  },
});

export const OUTCOME_TYPES = [
  'dot',
  'single',
  'double',
  'triple',
  'four',
  'six',
  'wicket',
  'wide',
  'noball',
];

const OUTCOME_WEIGHTS = [
  { type: 'dot', weight: 30 },
  { type: 'single', weight: 30 },
  { type: 'double', weight: 10 },
  { type: 'triple', weight: 2 },
  { type: 'four', weight: 10 },
  { type: 'six', weight: 5 },
  { type: 'wicket', weight: 5 },
  { type: 'wide', weight: 5 },
  { type: 'noball', weight: 3 },
];

const TOTAL_WEIGHT = OUTCOME_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
const DISMISSAL_TYPES = ['bowled', 'caught', 'lbw', 'run out'];

export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function calculateRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

export function pickWeightedOutcome(rng = Math.random) {
  const roll = rng() * TOTAL_WEIGHT;
  let cumulative = 0;
  for (const item of OUTCOME_WEIGHTS) {
    cumulative += item.weight;
    if (roll < cumulative) {
      return item.type;
    }
  }
  return 'dot';
}

export function pickDismissalType(rng = Math.random) {
  const idx = Math.floor(rng() * DISMISSAL_TYPES.length);
  return DISMISSAL_TYPES[Math.min(idx, DISMISSAL_TYPES.length - 1)];
}

function getTeamByName(teams, name) {
  return teams.home.name === name ? teams.home : teams.away;
}

function getBowlerPool(bowlingTeam) {
  // Last 5 players act as designated bowling attack in this simulated T20 roster.
  return bowlingTeam.players.slice(6, 11);
}

export function createInitialInningsFields({ teams, battingTeamName, bowlingTeamName }) {
  const battingTeam = getTeamByName(teams, battingTeamName);
  const bowlingTeam = getTeamByName(teams, bowlingTeamName);
  const bowlers = getBowlerPool(bowlingTeam);

  return {
    battingTeam: battingTeam.name,
    bowlingTeam: bowlingTeam.name,
    score: {
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
    },
    striker: battingTeam.players[0],
    nonStriker: battingTeam.players[1],
    currentBowler: bowlers[0],
    nextBatterIndex: 2,
    bowlerIndex: 0,
    currentOverRuns: 0,
    currentOverDelivery: 0,
    batterStats: battingTeam.players.slice(0, 2).map((name) => ({
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: null,
    })),
    bowlerStats: [
      {
        name: bowlers[0],
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        overs: '0.0',
      },
    ],
  };
}

export function createInitialDemoMatch({ cycleNumber = 1, lastSeq = 0, teams = DEMO_TEAMS } = {}) {
  const cycleId = `${DEMO_MATCH_ID}-c${cycleNumber}`;
  const inningsFields = createInitialInningsFields({
    teams,
    battingTeamName: teams.home.name,
    bowlingTeamName: teams.away.name,
  });

  return {
    matchId: DEMO_MATCH_ID,
    title: `${teams.home.name} vs ${teams.away.name} (Simulated T20)`,
    format: 'T20',
    simulated: true,
    status: 'live',
    cycleId,
    cycleNumber,
    teams,
    innings: 1,
    ...inningsFields,
    innings1Summary: null,
    target: null,
    result: null,
    lastSeq,
  };
}

function getOrCreateBatterStat(batterStats, batterName) {
  let stat = batterStats.find((b) => b.name === batterName);
  if (!stat) {
    stat = { name: batterName, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null };
    batterStats.push(stat);
  }
  return stat;
}

function getOrCreateBowlerStat(bowlerStats, bowlerName) {
  let stat = bowlerStats.find((b) => b.name === bowlerName);
  if (!stat) {
    stat = { name: bowlerName, legalBalls: 0, runs: 0, wickets: 0, overs: '0.0' };
    bowlerStats.push(stat);
  }
  return stat;
}

function buildDeliveryFromOutcome(outcome, dismissalType) {
  switch (outcome) {
    case 'dot':
      return { runsOffBat: 0, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'single':
      return { runsOffBat: 1, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'double':
      return { runsOffBat: 2, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'triple':
      return { runsOffBat: 3, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'four':
      return { runsOffBat: 4, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'six':
      return { runsOffBat: 6, extras: 0, extraType: null, legal: true, isWicket: false, dismissal: null };
    case 'wicket':
      return {
        runsOffBat: 0,
        extras: 0,
        extraType: null,
        legal: true,
        isWicket: true,
        dismissal: dismissalType || 'bowled',
      };
    case 'wide':
      return { runsOffBat: 0, extras: 1, extraType: 'wide', legal: false, isWicket: false, dismissal: null };
    case 'noball':
      return { runsOffBat: 0, extras: 1, extraType: 'noball', legal: false, isWicket: false, dismissal: null };
    default:
      throw new Error(`Unsupported delivery outcome: ${outcome}`);
  }
}

/**
 * Pure state transition: applies a single delivery outcome to a cloned match state.
 * Never resets `lastSeq` across innings or match cycles.
 */
export function applyDelivery(matchState, { outcome, dismissalType, rng = Math.random } = {}) {
  const chosenOutcome = outcome || pickWeightedOutcome(rng);
  const chosenDismissal =
    chosenOutcome === 'wicket' ? dismissalType || pickDismissalType(rng) : null;

  // Deep clone plain fields so callers never experience accidental mutation.
  const state = structuredClone(matchState);
  const events = [];

  // Record the active cycle/innings/over before advancing.
  const overNumber = Math.floor(state.score.legalBalls / 6) + 1;
  const deliveryNumber = state.currentOverDelivery + 1;
  const ballCycleId = state.cycleId;
  const ballCycleNumber = state.cycleNumber;
  const ballInnings = state.innings;
  const batterName = state.striker;
  const bowlerName = state.currentBowler;

  const isFirstDeliveryOfOver = state.score.legalBalls % 6 === 0 && state.currentOverDelivery === 0;
  if (isFirstDeliveryOfOver) {
    events.push({
      type: 'over_started',
      matchId: state.matchId,
      cycleId: ballCycleId,
      innings: ballInnings,
      over: overNumber,
    });
  }

  const d = buildDeliveryFromOutcome(chosenOutcome, chosenDismissal);
  const totalRuns = d.runsOffBat + d.extras;

  const nextSeq = state.lastSeq + 1;
  state.lastSeq = nextSeq;
  state.currentOverDelivery = deliveryNumber;
  state.currentOverRuns += totalRuns;

  // Update team totals
  state.score.runs += totalRuns;
  if (d.legal) {
    state.score.legalBalls += 1;
  }
  state.score.overs = formatOvers(state.score.legalBalls);
  state.score.runRate = calculateRunRate(state.score.runs, state.score.legalBalls);

  // Update batter stats
  const batterStat = getOrCreateBatterStat(state.batterStats, batterName);
  if (d.legal) {
    batterStat.balls += 1;
  }
  batterStat.runs += d.runsOffBat;
  if (d.runsOffBat === 4) batterStat.fours += 1;
  if (d.runsOffBat === 6) batterStat.sixes += 1;

  // Update bowler stats
  const bowlerStat = getOrCreateBowlerStat(state.bowlerStats, bowlerName);
  bowlerStat.runs += totalRuns;
  if (d.legal) {
    bowlerStat.legalBalls += 1;
    bowlerStat.overs = formatOvers(bowlerStat.legalBalls);
  }

  let batterOut = null;
  if (d.isWicket) {
    state.score.wickets += 1;
    batterStat.out = true;
    batterStat.dismissal = d.dismissal;
    batterOut = batterName;
    if (d.dismissal !== 'run out') {
      bowlerStat.wickets += 1;
    }
  }

  // Build ball document matching Ball model schema.
  const ball = {
    matchId: state.matchId,
    seq: nextSeq,
    cycleId: ballCycleId,
    cycleNumber: ballCycleNumber,
    innings: ballInnings,
    over: overNumber,
    delivery: deliveryNumber,
    legal: d.legal,
    batter: batterName,
    bowler: bowlerName,
    runsOffBat: d.runsOffBat,
    extras: d.extras,
    extraType: d.extraType,
    totalRuns,
    wicket: {
      isWicket: d.isWicket,
      type: d.dismissal,
      batterOut,
    },
    scoreAfter: {
      runs: state.score.runs,
      wickets: state.score.wickets,
      legalBalls: state.score.legalBalls,
      overs: state.score.overs,
      runRate: state.score.runRate,
      innings: ballInnings,
      target: state.target,
    },
    timestamp: new Date(),
  };

  // Strike rotation on odd runs off bat.
  if (d.runsOffBat % 2 === 1) {
    [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
  }

  // Bring in next batter if wicket fell and innings continues.
  const battingTeam = getTeamByName(state.teams, state.battingTeam);
  if (d.isWicket && state.score.wickets < MAX_WICKETS_PER_INNINGS) {
    const nextBatter = battingTeam.players[state.nextBatterIndex];
    state.nextBatterIndex += 1;
    if (nextBatter) {
      state.striker = nextBatter;
      getOrCreateBatterStat(state.batterStats, nextBatter);
    }
  }

  const inningsAllOut = state.score.wickets >= MAX_WICKETS_PER_INNINGS;
  const inningsBallsDone = state.score.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS;
  const targetChased = state.innings === 2 && state.target !== null && state.score.runs >= state.target;

  // Complete over on every 6th legal delivery.
  const overCompleted = d.legal && state.score.legalBalls % 6 === 0;
  if (overCompleted) {
    events.push({
      type: 'over_completed',
      matchId: state.matchId,
      cycleId: ballCycleId,
      innings: ballInnings,
      over: overNumber,
      overRuns: state.currentOverRuns,
    });

    // End-of-over strike rotation and bowler rotation (if innings continues).
    if (!inningsAllOut && !inningsBallsDone && !targetChased) {
      [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
      const bowlingTeam = getTeamByName(state.teams, state.bowlingTeam);
      const bowlers = getBowlerPool(bowlingTeam);
      state.bowlerIndex = (state.bowlerIndex + 1) % bowlers.length;
      state.currentBowler = bowlers[state.bowlerIndex];
      getOrCreateBowlerStat(state.bowlerStats, state.currentBowler);
      state.currentOverRuns = 0;
      state.currentOverDelivery = 0;
    }
  }

  // Check innings / match lifecycle transitions.
  if (state.innings === 1 && (inningsAllOut || inningsBallsDone)) {
    const innings1Summary = {
      team: state.battingTeam,
      runs: state.score.runs,
      wickets: state.score.wickets,
      legalBalls: state.score.legalBalls,
      overs: state.score.overs,
      runRate: state.score.runRate,
    };

    events.push({
      type: 'innings_completed',
      matchId: state.matchId,
      cycleId: ballCycleId,
      innings: 1,
      summary: innings1Summary,
    });

    // Transition immediately to innings 2 with target = innings1.runs + 1.
    const nextFields = createInitialInningsFields({
      teams: state.teams,
      battingTeamName: state.bowlingTeam,
      bowlingTeamName: state.battingTeam,
    });

    state.innings = 2;
    state.innings1Summary = innings1Summary;
    state.target = innings1Summary.runs + 1;
    state.status = 'live';
    Object.assign(state, nextFields);
  } else if (state.innings === 2 && (targetChased || inningsAllOut || inningsBallsDone)) {
    let resultText;
    if (targetChased) {
      const wicketsRemaining = MAX_WICKETS_PER_INNINGS - state.score.wickets;
      resultText = `${state.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
    } else if (state.score.runs === state.target - 1) {
      resultText = 'Match tied';
    } else {
      const runsShort = state.target - 1 - state.score.runs;
      resultText = `${state.bowlingTeam} won by ${runsShort} run${runsShort === 1 ? '' : 's'}`;
    }

    const completedSummary = {
      matchId: state.matchId,
      cycleId: ballCycleId,
      cycleNumber: ballCycleNumber,
      result: resultText,
      innings1: state.innings1Summary,
      innings2: {
        team: state.battingTeam,
        runs: state.score.runs,
        wickets: state.score.wickets,
        legalBalls: state.score.legalBalls,
        overs: state.score.overs,
        runRate: state.score.runRate,
      },
    };

    events.push({
      type: 'innings_completed',
      matchId: state.matchId,
      cycleId: ballCycleId,
      innings: 2,
      summary: completedSummary.innings2,
    });

    events.push({
      type: 'match_completed',
      ...completedSummary,
    });

    // Automatically roll over to next match cycle immediately while preserving global lastSeq.
    const nextMatch = createInitialDemoMatch({
      cycleNumber: ballCycleNumber + 1,
      lastSeq: state.lastSeq,
      teams: state.teams,
    });
    nextMatch.result = `Prev: ${resultText}`;
    return {
      nextState: nextMatch,
      ball,
      lifecycleEvents: events,
    };
  }

  return {
    nextState: state,
    ball,
    lifecycleEvents: events,
  };
}
