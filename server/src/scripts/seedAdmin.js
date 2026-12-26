import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { User, serializeUser } from '../models/User.js';
import { hashPassword, MAX_BCRYPT_BYTES, MIN_PASSWORD_LENGTH } from '../utils/password.js';

const seedAdminSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('ADMIN_SEED_EMAIL must be a valid email')),
  password: z
    .string({ error: 'ADMIN_SEED_PASSWORD is required' })
    .refine((v) => v.length >= MIN_PASSWORD_LENGTH, `ADMIN_SEED_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`)
    .refine((v) => Buffer.byteLength(v, 'utf8') <= MAX_BCRYPT_BYTES, `ADMIN_SEED_PASSWORD must not exceed ${MAX_BCRYPT_BYTES} bytes`),
  name: z.string().trim().min(2).max(80).default('Krikbuzz Admin'),
});

/**
 * Idempotently creates an admin user if absent.
 * - Never resets an existing admin's password.
 * - Never silently promotes an existing fan account to admin.
 */
export async function seedAdminUser({ email, password, name = 'Krikbuzz Admin', saltRounds = 12 }) {
  const parsed = seedAdminSchema.safeParse({ email, password, name });
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => i.message).join('; ');
    throw new Error(`Invalid admin seed configuration: ${details}`);
  }

  const normalizedEmail = parsed.data.email;
  const existing = await User.findOne({ email: normalizedEmail });

  if (existing) {
    if (existing.role !== 'admin') {
      throw new Error(
        `Refusing to silently promote existing non-admin user (${existing.role}) for ADMIN_SEED_EMAIL.`
      );
    }
    return { status: 'existing', user: serializeUser(existing) };
  }

  const passwordHash = await hashPassword(parsed.data.password, saltRounds);

  try {
    const created = await User.create({
      name: parsed.data.name,
      email: normalizedEmail,
      passwordHash,
      role: 'admin',
    });
    return { status: 'created', user: serializeUser(created) };
  } catch (err) {
    if (err?.code === 11000) {
      const raced = await User.findOne({ email: normalizedEmail });
      if (raced && raced.role !== 'admin') {
        throw new Error(
          `Refusing to silently promote existing non-admin user (${raced.role}) for ADMIN_SEED_EMAIL.`
        );
      }
      if (raced) {
        return { status: 'existing', user: serializeUser(raced) };
      }
    }
    throw err;
  }
}

async function runCli() {
  const env = loadEnv();
  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required to run seed:admin.');
  }
  if (!env.ADMIN_SEED_EMAIL || !env.ADMIN_SEED_PASSWORD) {
    throw new Error('ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must both be set in .env.');
  }

  await connectDatabase(env.MONGODB_URI);
  try {
    const result = await seedAdminUser({
      email: env.ADMIN_SEED_EMAIL,
      password: env.ADMIN_SEED_PASSWORD,
      name: env.ADMIN_SEED_NAME || 'Krikbuzz Admin',
      saltRounds: env.BCRYPT_SALT_ROUNDS,
    });
    console.log(
      `[seed:admin] ${result.status === 'created' ? 'Created' : 'Skipped existing'} admin account (${result.user.email}).`
    );
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error('[seed:admin]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
