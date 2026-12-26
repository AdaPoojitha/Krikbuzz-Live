import mongoose from 'mongoose';
import { User, serializeUser } from '../models/User.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { AppError } from '../utils/errors.js';

/**
 * Parses and verifies `Authorization: Bearer <token>`, then loads the trusted
 * user identity and role from MongoDB so client-claimed roles are never trusted.
 */
export function createAuthenticate(getJwtSecret) {
  return async function authenticate(req, _res, next) {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(401, 'Authentication required', { code: 'TOKEN_MISSING' });
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        throw new AppError(401, 'Authentication required', { code: 'TOKEN_MISSING' });
      }

      let payload;
      try {
        payload = verifyAccessToken({ token, secret: getJwtSecret() });
      } catch (err) {
        if (err instanceof AppError) throw err;
        const message =
          err?.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid authentication token';
        throw new AppError(401, message, { code: err?.name || 'TOKEN_INVALID' });
      }

      const userId = payload?.sub;
      if (!userId || !mongoose.isValidObjectId(userId)) {
        throw new AppError(401, 'Invalid authentication token', { code: 'TOKEN_INVALID' });
      }

      const user = await User.findById(userId);
      if (!user) {
        throw new AppError(401, 'Authentication required', { code: 'USER_NOT_FOUND' });
      }

      req.user = serializeUser(user);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Validates Bearer token when provided; allows anonymous requests when absent.
 */
export function createOptionalAuthenticate(getJwtSecret) {
  const authenticate = createAuthenticate(getJwtSecret);
  return function optionalAuthenticate(req, res, next) {
    if (!req.headers.authorization) {
      return next();
    }
    return authenticate(req, res, next);
  };
}

/**
 * Enforces server-side role checks using the DB-loaded `req.user.role`.
 * Use after `authenticate`: e.g. `router.post('/simulate', authenticate, requireRole('admin'), handler)`.
 */
export function requireRole(...allowedRoles) {
  return function roleGuard(req, _res, next) {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required', { code: 'TOKEN_MISSING' }));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'Forbidden: insufficient permissions', { code: 'FORBIDDEN' }));
    }
    next();
  };
}
