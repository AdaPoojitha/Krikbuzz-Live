import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { User, serializeUser } from '../models/User.js';
import { hashPassword, MAX_BCRYPT_BYTES, MIN_PASSWORD_LENGTH } from '../utils/password.js';

const seedFanSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('TEST_FAN_EMAIL must be a valid email')),
  password: z
    .string({ error: 'TEST_FAN_PASSWORD is required' })
    .refine((v) => v.length >= MIN_PASSWORD_LENGTH, `TEST_FAN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`)
    .refine((v) => Buffer.byteLength(v, 'utf8') <= MAX_BCRYPT_BYTES, `TEST_FAN_PASSWORD must not exceed ${MAX_BCRYPT_BYTES} bytes`),
  name: z.string().trim().min(2).max(80).default('Evaluation Fan'),
});

/**
 * Optionally seeds a dedicated disposable fan evaluation account (never admin).
 * Never resets passwords on existing accounts.
 */
export async function seedTestFanUser({ email, password, name = 'Evaluation Fan', saltRounds = 12 }) {
  const parsed = seedFanSchema.safeParse({ email, password, name });
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => i.message).join('; ');
    throw new Error(`Invalid test fan seed configuration: ${details}`);
  }

  const normalizedEmail = parsed.data.email;
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    if (existing.role === 'admin') {
      throw new Error('TEST_FAN_EMAIL must not point to an existing admin account.');
    }
    return { status: 'existing', user: serializeUser(existing) };
  }

  const passwordHash = await hashPassword(parsed.data.password, saltRounds);
  const created = await User.create({
    name: parsed.data.name,
    email: normalizedEmail,
    passwordHash,
    role: 'fan',
  });

  return { status: 'created', user: serializeUser(created) };
}

async function runCli() {
  const env = loadEnv();
  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required to run seed:fan.');
  }
  if (!env.TEST_FAN_EMAIL || !env.TEST_FAN_PASSWORD) {
    throw new Error('TEST_FAN_EMAIL and TEST_FAN_PASSWORD must both be set in .env.');
  }

  await connectDatabase(env.MONGODB_URI);
  try {
    const result = await seedTestFanUser({
      email: env.TEST_FAN_EMAIL,
      password: env.TEST_FAN_PASSWORD,
      name: env.TEST_FAN_NAME || 'Evaluation Fan',
      saltRounds: env.BCRYPT_SALT_ROUNDS,
    });
    console.log(
      `[seed:fan] ${result.status === 'created' ? 'Created' : 'Skipped existing'} disposable fan account (${result.user.email}).`
    );
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error('[seed:fan]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
