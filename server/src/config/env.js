import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load root .env file if present (never throws if absent; hosting platforms inject env vars directly).
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const emptyToUndefined = (value) => (value === '' ? undefined : value);

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://'
      )
      .optional()
  ),
  JWT_SECRET: optionalString,
  JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-2.5-flash'),
  CLIENT_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  ADMIN_SEED_EMAIL: z.preprocess(emptyToUndefined, z.string().trim().pipe(z.email()).optional()),
  ADMIN_SEED_PASSWORD: optionalString,
  ADMIN_SEED_NAME: optionalString,
});

/**
 * Validates process.env against the project schema without logging secret values.
 * Optional service variables (MongoDB, JWT, Gemini) are validated for format when
 * provided now, and will be enforced as required in the phases that activate them.
 */
export function loadEnv(rawEnv = process.env) {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const env = result.data;

  if (env.JWT_SECRET && env.NODE_ENV === 'production' && env.JWT_SECRET.length < 32) {
    throw new Error(
      'Invalid environment configuration:\n  - JWT_SECRET: must be at least 32 characters in production'
    );
  }

  const hasAdminSeedEmail = Boolean(env.ADMIN_SEED_EMAIL);
  const hasAdminSeedPassword = Boolean(env.ADMIN_SEED_PASSWORD);
  if (hasAdminSeedEmail !== hasAdminSeedPassword) {
    console.warn(
      '[env] Warning: ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD should both be set (or both left blank) for admin seeding.'
    );
  }

  return Object.freeze(env);
}
