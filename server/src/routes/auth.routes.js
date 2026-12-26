import { Router } from 'express';
import { createAuthController } from '../controllers/auth.controller.js';
import { createAuthenticate } from '../middleware/auth.js';
import { createAuthRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter({ env }) {
  const router = Router();

  const getAuthConfig = () => ({
    jwtSecret: env?.JWT_SECRET ?? process.env.JWT_SECRET,
    jwtExpiresIn: env?.JWT_EXPIRES_IN ?? process.env.JWT_EXPIRES_IN ?? '24h',
    saltRounds: env?.BCRYPT_SALT_ROUNDS ?? Number(process.env.BCRYPT_SALT_ROUNDS || 12),
  });

  const controller = createAuthController(getAuthConfig);
  const authenticate = createAuthenticate(() => getAuthConfig().jwtSecret);
  const authRateLimiter = createAuthRateLimiter({
    windowMs: env?.AUTH_RATE_LIMIT_WINDOW_MS,
    max: env?.AUTH_RATE_LIMIT_MAX,
    nodeEnv: env?.NODE_ENV ?? process.env.NODE_ENV,
  });

  router.post('/signup', authRateLimiter, controller.signup);
  router.post('/login', authRateLimiter, controller.login);
  router.get('/me', authenticate, controller.getMe);

  return router;
}
