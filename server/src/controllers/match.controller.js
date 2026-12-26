import { z } from 'zod';
import { Ball, serializeBall } from '../models/Ball.js';
import { OUTCOME_TYPES } from '../utils/scoringEngine.js';
import {
  listMatches,
  matchExists,
  simulateNextDelivery,
} from '../services/simulation.service.js';
import { AppError } from '../utils/errors.js';

const simulateBodySchema = z
  .object({
    outcome: z.enum(OUTCOME_TYPES).optional(),
  })
  .strict();

function parseSinceQuery(rawSince) {
  // Missing `since` parameter defaults to 0 (returns all stored balls with seq > 0).
  if (rawSince === undefined || rawSince === '') {
    return 0;
  }
  if (Array.isArray(rawSince) || typeof rawSince !== 'string' || !/^\d+$/.test(rawSince)) {
    throw new AppError(400, 'Query parameter "since" must be a non-negative integer', {
      code: 'INVALID_SINCE',
    });
  }
  const value = Number(rawSince);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(400, 'Query parameter "since" must be a non-negative safe integer', {
      code: 'INVALID_SINCE',
    });
  }
  return value;
}

export async function getMatches(_req, res, next) {
  try {
    const matches = await listMatches();
    res.status(200).json({ matches });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/matches/:id/balls?since=<seq>
 * Required response shape: { "balls": [...] }
 * Streams ordered documents using the { matchId: 1, seq: 1 } compound index
 * so long replays stay memory-safe with zero silent truncation.
 */
export async function getMatchBalls(req, res, next) {
  try {
    const matchId = req.params.id;
    const since = parseSinceQuery(req.query.since);

    const exists = await matchExists(matchId);
    if (!exists) {
      throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.write('{"balls":[');

    const cursor = Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean()
      .cursor();

    let first = true;
    try {
      for await (const doc of cursor) {
        if (!first) {
          res.write(',');
        }
        first = false;
        res.write(JSON.stringify(serializeBall(doc)));
      }
      res.write(']}');
      res.end();
    } catch (streamErr) {
      if (!res.headersSent) {
        return next(streamErr);
      }
      res.destroy(streamErr);
    }
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/matches/:id/simulate (admin only)
 * Generates exactly one delivery through the locked transactional pipeline.
 */
export async function postSimulateMatch(req, res, next) {
  try {
    const matchId = req.params.id;
    const parsed = simulateBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid simulation request body';
      throw new AppError(400, msg, { code: 'VALIDATION_ERROR' });
    }

    const result = await simulateNextDelivery(matchId, {
      outcome: parsed.data.outcome,
    });

    res.status(201).json({
      ball: result.ball,
      match: result.match,
    });
  } catch (err) {
    next(err);
  }
}
