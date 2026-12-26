import { describe, it, expect } from 'vitest';
import {
  createInitialDemoMatch,
  applyDelivery,
  formatOvers,
  calculateRunRate,
  MAX_LEGAL_BALLS_PER_INNINGS,
} from '../server/src/utils/scoringEngine.js';
import { createSeededRng } from '../server/src/utils/rng.js';

describe('Pure Cricket Scoring Engine', () => {
  it('scores dot ball correctly', () => {
    const start = createInitialDemoMatch();
    const { nextState, ball } = applyDelivery(start, { outcome: 'dot' });

    expect(ball.totalRuns).toBe(0);
    expect(ball.legal).toBe(true);
    expect(ball.seq).toBe(1);
    expect(nextState.score).toMatchObject({
      runs: 0,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
      runRate: 0,
    });
    expect(nextState.batterStats[0]).toMatchObject({ runs: 0, balls: 1 });
  });

  it('scores fours and sixes and tracks batter boundary stats', () => {
    let state = createInitialDemoMatch();
    const striker = state.striker;

    ({ nextState: state } = applyDelivery(state, { outcome: 'four' }));
    ({ nextState: state } = applyDelivery(state, { outcome: 'six' }));

    expect(state.score.runs).toBe(10);
    expect(state.score.legalBalls).toBe(2);
    expect(state.score.overs).toBe('0.2');
    expect(state.score.runRate).toBe(30);
    const stat = state.batterStats.find((b) => b.name === striker);
    expect(stat).toMatchObject({ runs: 10, balls: 2, fours: 1, sixes: 1 });
  });

  it('scores wickets, replaces striker, and credits bowler except on run out', () => {
    let state = createInitialDemoMatch();
    const firstStriker = state.striker;
    const bowler = state.currentBowler;

    const r1 = applyDelivery(state, { outcome: 'wicket', dismissalType: 'bowled' });
    state = r1.nextState;
    expect(state.score.wickets).toBe(1);
    expect(r1.ball.wicket).toMatchObject({
      isWicket: true,
      type: 'bowled',
      batterOut: firstStriker,
    });
    expect(state.striker).not.toBe(firstStriker);
    expect(state.bowlerStats.find((bw) => bw.name === bowler).wickets).toBe(1);

    // Run out does NOT credit bowler
    const r2 = applyDelivery(state, { outcome: 'wicket', dismissalType: 'run out' });
    state = r2.nextState;
    expect(state.score.wickets).toBe(2);
    expect(state.bowlerStats.find((bw) => bw.name === bowler).wickets).toBe(1);
  });

  it('scores wides and no-balls without incrementing legal ball count or overs', () => {
    let state = createInitialDemoMatch();
    const r1 = applyDelivery(state, { outcome: 'wide' });
    state = r1.nextState;
    expect(r1.ball.legal).toBe(false);
    expect(r1.ball.extraType).toBe('wide');
    expect(r1.ball.extras).toBe(1);
    expect(state.score).toMatchObject({ runs: 1, legalBalls: 0, overs: '0.0', runRate: 0 });
    expect(state.currentOverRuns).toBe(1);

    const r2 = applyDelivery(state, { outcome: 'noball' });
    state = r2.nextState;
    expect(r2.ball.legal).toBe(false);
    expect(r2.ball.extraType).toBe('noball');
    expect(r2.ball.extras).toBe(1);
    expect(state.score).toMatchObject({ runs: 2, legalBalls: 0, overs: '0.0', runRate: 0 });
    expect(state.currentOverRuns).toBe(2);
  });

  it('uses exact cricket over notation (4.5 -> 5.0, never 4.6) and handles zero legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(29)).toBe('4.5');
    expect(formatOvers(30)).toBe('5.0');
    expect(formatOvers(120)).toBe('20.0');
    expect(calculateRunRate(15, 0)).toBe(0);
    expect(calculateRunRate(45, 30)).toBe(9);
  });

  it('completes an over after 6 legal deliveries, rotates strike & bowler, and tracks over runs', () => {
    let state = createInitialDemoMatch();
    const initialStriker = state.striker;
    const initialNonStriker = state.nonStriker;
    const initialBowler = state.currentBowler;

    // 1 wide + 6 dots: over completes on 7th delivery with 1 over run (including extras)
    ({ nextState: state } = applyDelivery(state, { outcome: 'wide' }));
    for (let i = 0; i < 5; i++) {
      ({ nextState: state } = applyDelivery(state, { outcome: 'dot' }));
    }
    expect(state.score.overs).toBe('0.5');

    const last = applyDelivery(state, { outcome: 'dot' });
    state = last.nextState;
    expect(state.score.overs).toBe('1.0');
    expect(last.lifecycleEvents.find((e) => e.type === 'over_completed')).toMatchObject({
      over: 1,
      overRuns: 1,
    });
    // End-of-over strike rotation after dots
    expect(state.striker).toBe(initialNonStriker);
    expect(state.nonStriker).toBe(initialStriker);
    expect(state.currentBowler).not.toBe(initialBowler);
    expect(state.currentOverRuns).toBe(0);
  });

  it('rotates strike on odd runs off bat (1 and 3)', () => {
    let state = createInitialDemoMatch();
    const s0 = state.striker;
    const ns0 = state.nonStriker;

    ({ nextState: state } = applyDelivery(state, { outcome: 'single' }));
    expect(state.striker).toBe(ns0);
    expect(state.nonStriker).toBe(s0);

    ({ nextState: state } = applyDelivery(state, { outcome: 'triple' }));
    expect(state.striker).toBe(s0);
    expect(state.nonStriker).toBe(ns0);
  });

  it('ends innings 1 after 20 legal overs and sets innings 2 target accurately', () => {
    let state = createInitialDemoMatch();
    let lastEvents = [];
    for (let i = 0; i < MAX_LEGAL_BALLS_PER_INNINGS; i++) {
      const res = applyDelivery(state, { outcome: 'single' });
      state = res.nextState;
      lastEvents = res.lifecycleEvents;
    }

    expect(state.innings).toBe(2);
    expect(state.target).toBe(121);
    expect(state.innings1Summary).toMatchObject({ runs: 120, legalBalls: 120, overs: '20.0' });
    expect(state.battingTeam).toBe('Australia');
    expect(lastEvents.some((e) => e.type === 'innings_completed')).toBe(true);
  });

  it('ends innings 1 after 10 wickets', () => {
    let state = createInitialDemoMatch();
    for (let i = 0; i < 10; i++) {
      ({ nextState: state } = applyDelivery(state, { outcome: 'wicket', dismissalType: 'caught' }));
    }

    expect(state.innings).toBe(2);
    expect(state.innings1Summary).toMatchObject({ wickets: 10, runs: 0 });
    expect(state.target).toBe(1);
  });

  it('ends chase when target is reached and loops cleanly preserving global seq', () => {
    let state = createInitialDemoMatch({ cycleNumber: 1, lastSeq: 0 });
    // Score 1 run in innings 1, then all out -> target = 2
    ({ nextState: state } = applyDelivery(state, { outcome: 'single' }));
    for (let i = 0; i < 10; i++) {
      ({ nextState: state } = applyDelivery(state, { outcome: 'wicket', dismissalType: 'lbw' }));
    }
    expect(state.innings).toBe(2);
    expect(state.target).toBe(2);
    expect(state.lastSeq).toBe(11);

    // Chasing team hits a four -> target reached -> automatic rollover to cycle 2
    const chaseWin = applyDelivery(state, { outcome: 'four' });
    expect(chaseWin.lifecycleEvents.find((e) => e.type === 'match_completed')).toMatchObject({
      cycleNumber: 1,
      result: 'Australia won by 10 wickets',
    });
    expect(chaseWin.nextState.matchId).toBe('demo');
    expect(chaseWin.nextState.cycleNumber).toBe(2);
    expect(chaseWin.nextState.cycleId).toBe('demo-c2');
    expect(chaseWin.nextState.innings).toBe(1);
    expect(chaseWin.nextState.score.runs).toBe(0);
    // Global seq NEVER resets!
    expect(chaseWin.nextState.lastSeq).toBe(12);
  });

  it('produces deterministic outcomes when given a seeded PRNG', () => {
    const runWithSeed = () => {
      const rng = createSeededRng(42);
      let state = createInitialDemoMatch();
      const seqRuns = [];
      for (let i = 0; i < 12; i++) {
        const res = applyDelivery(state, { rng });
        state = res.nextState;
        seqRuns.push(`${res.ball.extraType || res.ball.runsOffBat}:${res.ball.wicket.isWicket}`);
      }
      return seqRuns;
    };

    expect(runWithSeed()).toStrictEqual(runWithSeed());
  });
});
