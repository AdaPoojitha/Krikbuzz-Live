import bcrypt from 'bcryptjs';
import { User, serializeUser } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signAccessToken } from '../utils/jwt.js';

// Precomputed dummy hash to equalize timing when login email does not exist.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('krikbuzz-dummy-timing-guard', 10);

/**
 * Creates a new `fan` user account. Never accepts or assigns elevated roles.
 * Handles concurrent duplicate email inserts via MongoDB unique index (code 11000).
 */
export async function signupUser({ name, email, password }, { jwtSecret, jwtExpiresIn, saltRounds }) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password, saltRounds);

  let user;
  try {
    user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: 'fan',
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(409, 'An account with this email already exists', {
        code: 'DUPLICATE_EMAIL',
      });
    }
    throw err;
  }

  const publicUser = serializeUser(user);
  const token = signAccessToken({
    userId: publicUser.id,
    secret: jwtSecret,
    expiresIn: jwtExpiresIn,
  });

  return { token, user: publicUser };
}

/**
 * Authenticates an existing user using constant-time bcrypt comparison.
 * Returns a generic 401 message for both unknown email and wrong password.
 */
export async function loginUser({ email, password }, { jwtSecret, jwtExpiresIn }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    throw new AppError(401, 'Invalid email or password', { code: 'INVALID_CREDENTIALS' });
  }

  const isMatch = await verifyPassword(password, user.passwordHash);
  if (!isMatch) {
    throw new AppError(401, 'Invalid email or password', { code: 'INVALID_CREDENTIALS' });
  }

  const publicUser = serializeUser(user);
  const token = signAccessToken({
    userId: publicUser.id,
    secret: jwtSecret,
    expiresIn: jwtExpiresIn,
  });

  return { token, user: publicUser };
}
