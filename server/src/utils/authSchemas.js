import { z } from 'zod';
import { MAX_BCRYPT_BYTES, MIN_PASSWORD_LENGTH } from './password.js';

const normalizedEmail = z.string().trim().toLowerCase().pipe(z.email('Please provide a valid email address'));

const passwordWithinBcryptLimit = z
  .string({ error: 'Password is required' })
  .refine(
    (val) => Buffer.byteLength(val, 'utf8') <= MAX_BCRYPT_BYTES,
    `Password must not exceed ${MAX_BCRYPT_BYTES} bytes`
  );

// Unknown fields such as `role` are stripped by default so clients cannot inject privileges.
export const signupSchema = z.object({
  name: z
    .string({ error: 'Name is required' })
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  email: normalizedEmail,
  password: passwordWithinBcryptLimit.refine(
    (val) => val.length >= MIN_PASSWORD_LENGTH,
    `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
  ),
});

export const loginSchema = z.object({
  email: normalizedEmail,
  password: passwordWithinBcryptLimit.refine(
    (val) => val.length >= 1,
    'Password is required'
  ),
});
