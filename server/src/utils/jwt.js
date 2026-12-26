import jwt from 'jsonwebtoken';
import { AppError } from './errors.js';

export const JWT_ALGORITHM = 'HS256';
export const JWT_ISSUER = 'krikbuzz-live';

/**
 * Signs a minimal access token containing the subject user ID.
 * Server middleware always loads the trusted role from MongoDB.
 */
export function signAccessToken({ userId, secret, expiresIn = '24h' }) {
  if (!secret) {
    throw new AppError(500, 'JWT signing configuration is unavailable');
  }
  return jwt.sign({ sub: userId }, secret, {
    algorithm: JWT_ALGORITHM,
    expiresIn,
    issuer: JWT_ISSUER,
  });
}

/**
 * Verifies signature, algorithm (HS256 only), issuer, and expiry.
 */
export function verifyAccessToken({ token, secret }) {
  if (!secret) {
    throw new AppError(500, 'JWT verification configuration is unavailable');
  }
  return jwt.verify(token, secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
  });
}
