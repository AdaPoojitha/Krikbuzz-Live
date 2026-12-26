import { rateLimit } from 'express-rate-limit';

export function createAuthRateLimiter({ windowMs = 15 * 60 * 1000, max = 100, nodeEnv } = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => nodeEnv === 'test',
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many authentication attempts. Please try again later.',
      });
    },
  });
}
