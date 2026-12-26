import bcrypt from 'bcryptjs';
import { AppError } from './errors.js';

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_BCRYPT_BYTES = 72;

export function assertPasswordWithinBcryptLimit(password) {
  if (typeof password !== 'string') {
    throw new AppError(400, 'Password must be a string');
  }
  const byteLength = Buffer.byteLength(password, 'utf8');
  if (byteLength > MAX_BCRYPT_BYTES) {
    throw new AppError(400, `Password must not exceed ${MAX_BCRYPT_BYTES} bytes`);
  }
}

export async function hashPassword(password, saltRounds = 12) {
  assertPasswordWithinBcryptLimit(password);
  const salt = await bcrypt.genSalt(saltRounds);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password, passwordHash) {
  if (typeof password !== 'string' || typeof passwordHash !== 'string') {
    return false;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_BYTES) {
    return false;
  }
  return bcrypt.compare(password, passwordHash);
}
