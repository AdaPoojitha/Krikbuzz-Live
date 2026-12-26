import { z } from 'zod';
import { AppError } from '../utils/errors.js';

const askBodySchema = z.object({
  question: z
    .string({ error: 'Question is required' })
    .trim()
    .min(2, 'Question must be at least 2 characters')
    .max(300, 'Question must not exceed 300 characters'),
});

/**
 * POST /api/matches/:id/ask
 * Exact contract response: { "answer": "..." }
 * Publicly usable with rate limiting to protect Gemini quota.
 */
export function createAskController({ askService, rateLimiter }) {
  return {
    async postAskMatch(req, res, next) {
      try {
        const matchId = req.params.id;
        const parsed = askBodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          const msg = parsed.error.issues[0]?.message || 'Invalid question';
          throw new AppError(400, msg, { code: 'VALIDATION_ERROR' });
        }

        const rateKey = req.user?.id ? `user:${req.user.id}` : `ip:${req.ip || 'unknown'}`;
        const limitRes = rateLimiter.consume(rateKey);
        if (!limitRes.allowed) {
          res.setHeader('Retry-After', String(limitRes.retryAfterSec));
          throw new AppError(429, 'Too many questions. Please wait and try again.', {
            code: 'ASK_RATE_LIMITED',
          });
        }

        const result = await askService.answerQuestion({
          matchId,
          question: parsed.data.question,
        });

        // Required exact top-level answer field.
        res.status(200).json({
          answer: result.answer,
        });
      } catch (err) {
        next(err);
      }
    },
  };
}
