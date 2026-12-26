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
const optionalEmail = z.preprocess(
  emptyToUndefined,
  z.string().trim().pipe(z.email()).optional()
);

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
  JWT_EXPIRES_IN: z.string().trim().min(1).default('24h'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(2800),
  SIMULATOR_ENABLED: z
    .preprocess((val) => {
      if (val === undefined || val === '') return true;
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') return val.toLowerCase() !== 'false' && val !== '0';
      return Boolean(val);
    }, z.boolean())
    .default(true),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  GEMINI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  // Per-feature AI provider selection ('gemini' | 'ollama').
  // Zero-budget VM deployments set COMMENTARY_PROVIDER=ollama and keep MODERATION/ASK on gemini.
  COMMENTARY_PROVIDER: z.enum(['gemini', 'ollama']).default('gemini'),
  COMMENTARY_MODE: z.enum(['auto', 'full', 'constrained']).default('auto'),
  MODERATION_PROVIDER: z.enum(['gemini', 'ollama']).default('gemini'),
  ASK_PROVIDER: z.enum(['gemini', 'ollama']).default('gemini'),
  OLLAMA_ENABLED: z
    .preprocess((val) => {
      if (val === undefined || val === '') return true;
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') return val.toLowerCase() !== 'false' && val !== '0';
      return Boolean(val);
    }, z.boolean())
    .default(true),
  OLLAMA_BASE_URL: z
    .string()
    .trim()
    .refine(
      (val) => val.startsWith('http://') || val.startsWith('https://'),
      'OLLAMA_BASE_URL must start with http:// or https://'
    )
    .default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().trim().min(1).default('qwen2.5:0.5b'),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  OLLAMA_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  OLLAMA_NUM_CTX: z.coerce.number().int().min(512).max(8192).default(2048),
  CHAT_MAX_LENGTH: z.coerce.number().int().min(50).max(1000).default(300),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(60).default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  COMMENTARY_ENABLED: z
    .preprocess((val) => {
      if (val === undefined || val === '') return true;
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') return val.toLowerCase() !== 'false' && val !== '0';
      return Boolean(val);
    }, z.boolean())
    .default(true),
  COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(10).default(5),
  COMMENTARY_BATCH_WAIT_MS: z.coerce.number().int().min(200).max(60000).default(13000),
  COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  ASK_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(60).default(15),
  ASK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
  CLIENT_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  ADMIN_SEED_EMAIL: optionalEmail,
  ADMIN_SEED_PASSWORD: optionalString,
  ADMIN_SEED_NAME: optionalString,
  TEST_FAN_EMAIL: optionalEmail,
  TEST_FAN_PASSWORD: optionalString,
  TEST_FAN_NAME: optionalString,
});

/**
 * Validates process.env against the project schema without logging secret values.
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

  const hasTestFanEmail = Boolean(env.TEST_FAN_EMAIL);
  const hasTestFanPassword = Boolean(env.TEST_FAN_PASSWORD);
  if (hasTestFanEmail !== hasTestFanPassword) {
    console.warn(
      '[env] Warning: TEST_FAN_EMAIL and TEST_FAN_PASSWORD should both be set (or both left blank) for test fan seeding.'
    );
  }

  return Object.freeze(env);
}

/**
 * Ensures required runtime secrets exist before starting the persistent server.
 * Never logs secret values and never silently falls back to an in-memory database.
 */
export function assertServerRuntimeConfig(env) {
  const missing = [];
  if (!env.MONGODB_URI) missing.push('MONGODB_URI');
  if (!env.JWT_SECRET) missing.push('JWT_SECRET');

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables for server startup: ${missing.join(', ')}.\n` +
        'Copy .env.example to .env and configure them locally (never commit .env).'
    );
  }

  if (env.JWT_SECRET.length < 32) {
    throw new Error(
      'Invalid environment configuration:\n  - JWT_SECRET: must be at least 32 characters'
    );
  }
}
