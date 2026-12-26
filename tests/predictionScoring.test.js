import { describe, it, expect } from 'vitest';
import {
  determineBucket,
  calculatePredictionPoints,
  computePredictionWindow,
} from '../server/src/utils/predictionScoring.js';

describe('Pure Prediction Scoring & Window Rules', () => {
  it('maps exact bucket boundaries 0, 5, 6, 10, 11+', () => {
    expect(determineBucket(0)).toBe('0-5');
    expect(determineBucket(5)).toBe('0-5');
    expect(determineBucket(6)).toBe('6-10');
    expect(determineBucket(10)).toBe('6-10');
    expect(determineBucket(11)).toBe('11+');
    expect(determineBucket(24)).toBe('11+');
  });

  it('scores all 9 predicted x actual bucket combinations correctly', () => {
    const matrix = [
      ['0-5', '0-5', 10],
      ['0-5', '6-10', 3],
      ['0-5', '11+', 0],
      ['6-10', '0-5', 3],
      ['6-10', '6-10', 10],
      ['6-10', '11+', 3],
      ['11+', '0-5', 0],
      ['11+', '6-10', 3],
      ['11+', '11+', 10],
    ];

    for (const [predicted, actual, expectedPoints] of matrix) {
      expect(calculatePredictionPoints(predicted, actual)).toBe(expectedPoints);
    }
  });

  it('opens over 1 before any delivery, locks it on first delivery (even wide/no-ball), and closes after over 20 starts', () => {
    const base = {
      matchId: 'demo',
      cycleId: 'demo-c1',
      status: 'live',
      innings: 1,
      score: { legalBalls: 0 },
      currentOverDelivery: 0,
    };

    expect(computePredictionWindow(base)).toMatchObject({
      open: true,
      currentOver: 1,
      overStarted: false,
      eligibleOver: 1,
    });

    // Wide or no-ball sets currentOverDelivery = 1 while legalBalls stays 0
    expect(computePredictionWindow({ ...base, currentOverDelivery: 1 })).toMatchObject({
      open: true,
      currentOver: 1,
      overStarted: true,
      eligibleOver: 2,
    });

    // Between over 1 and over 2 (legalBalls = 6, currentOverDelivery = 0)
    expect(
      computePredictionWindow({ ...base, score: { legalBalls: 6 }, currentOverDelivery: 0 })
    ).toMatchObject({
      open: true,
      currentOver: 2,
      overStarted: false,
      eligibleOver: 2,
    });

    // Once over 20 begins (legalBalls = 114, currentOverDelivery = 1), no upcoming over remains
    expect(
      computePredictionWindow({ ...base, score: { legalBalls: 114 }, currentOverDelivery: 1 })
    ).toMatchObject({
      open: false,
      eligibleOver: null,
      reason: 'NO_UPCOMING_OVER_IN_INNINGS',
    });
  });
});
