import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function findLocalMongodBinary() {
  if (process.env.MONGOMS_SYSTEM_BINARY && fs.existsSync(process.env.MONGOMS_SYSTEM_BINARY)) {
    return process.env.MONGOMS_SYSTEM_BINARY;
  }
  if (process.platform === 'win32') {
    const baseDir = 'C:\\Program Files\\MongoDB\\Server';
    if (fs.existsSync(baseDir)) {
      const versions = fs.readdirSync(baseDir).sort().reverse();
      for (const ver of versions) {
        const candidate = path.join(baseDir, ver, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return undefined;
}
import { createApp } from '../server/src/app.js';
import { User } from '../server/src/models/User.js';
import { createAuthenticate, requireRole } from '../server/src/middleware/auth.js';
import { errorHandler } from '../server/src/middleware/errorHandler.js';
import { seedAdminUser } from '../server/src/scripts/seedAdmin.js';
import { seedTestFanUser } from '../server/src/scripts/seedTestFan.js';
import { JWT_ALGORITHM, JWT_ISSUER } from '../server/src/utils/jwt.js';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-32-chars-long';
const TEST_ENV = {
  NODE_ENV: 'test',
  PORT: 5000,
  JWT_SECRET: TEST_JWT_SECRET,
  JWT_EXPIRES_IN: '24h',
  BCRYPT_SALT_ROUNDS: 10, // faster for isolated test suite; production defaults to 12
  CLIENT_ORIGIN: 'http://localhost:5173',
};

let mongoServer;
let app;
let rbacTestApp;

beforeAll(async () => {
  const systemBinary = findLocalMongodBinary();
  mongoServer = await MongoMemoryServer.create(
    systemBinary ? { binary: { systemBinary } } : undefined
  );
  await mongoose.connect(mongoServer.getUri());
  await User.syncIndexes();

  app = createApp({ env: TEST_ENV });

  // Isolated test-only app to verify reusable authenticate + requireRole middleware
  // without adding Phase 3 endpoints (such as /simulate) to production routes.
  const authenticate = createAuthenticate(() => TEST_JWT_SECRET);
  rbacTestApp = express();
  rbacTestApp.get('/admin-check', authenticate, requireRole('admin'), (req, res) => {
    res.status(200).json({ ok: true, role: req.user.role, userId: req.user.id });
  });
  rbacTestApp.use(errorHandler);
}, 30000);

beforeEach(async () => {
  await User.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe('Phase 2 Auth & RBAC (isolated MongoMemoryServer)', () => {
  it('signs up a new fan with exact response shape and excludes passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: '  Riya Verma  ',
      email: '  Riya.Verma@Example.COM  ',
      password: 'StrongPassword!123',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.token.length).toBeGreaterThan(20);
    expect(Object.keys(res.body).sort()).toStrictEqual(['token', 'user']);
    expect(Object.keys(res.body.user).sort()).toStrictEqual(['email', 'id', 'name', 'role']);
    expect(res.body.user.name).toBe('Riya Verma');
    expect(res.body.user.email).toBe('riya.verma@example.com');
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(res.body.user).not.toHaveProperty('password');

    // Default Mongoose query excludes passwordHash
    const normalDoc = await User.findById(res.body.user.id);
    expect(normalDoc.passwordHash).toBeUndefined();

    // Explicit select confirms password is hashed with bcrypt (not plaintext)
    const docWithHash = await User.findById(res.body.user.id).select('+passwordHash');
    expect(docWithHash.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(docWithHash.passwordHash).not.toBe('StrongPassword!123');
    expect(await bcrypt.compare('StrongPassword!123', docWithHash.passwordHash)).toBe(true);
  });

  it('rejects duplicate email signup (case/whitespace normalized) with HTTP 409', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Fan One',
      email: 'duplicate@example.com',
      password: 'StrongPassword!123',
    });

    const dup = await request(app).post('/api/auth/signup').send({
      name: 'Fan Two',
      email: '  DUPLICATE@Example.com  ',
      password: 'AnotherPassword!456',
    });

    expect(dup.status).toBe(409);
    expect(dup.body).toHaveProperty('error');
  });

  it('handles concurrent duplicate signup attempts safely (1x 201, rest 409)', async () => {
    const payload = {
      name: 'Race Fan',
      email: 'race@example.com',
      password: 'StrongPassword!123',
    };

    const responses = await Promise.all([
      request(app).post('/api/auth/signup').send(payload),
      request(app).post('/api/auth/signup').send(payload),
      request(app).post('/api/auth/signup').send(payload),
    ]);

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toStrictEqual([201, 409, 409]);

    const count = await User.countDocuments({ email: 'race@example.com' });
    expect(count).toBe(1);
  });

  it('rejects missing/invalid signup fields and passwords exceeding 72 UTF-8 bytes', async () => {
    const cases = [
      { name: 'A', email: 'valid@example.com', password: 'StrongPassword!123' },
      { name: 'Valid Name', email: 'not-an-email', password: 'StrongPassword!123' },
      { name: 'Valid Name', email: 'valid@example.com', password: 'short' },
      { name: 'Valid Name', email: 'valid@example.com', password: 'x'.repeat(73) },
      { name: 'Valid Name', email: 'valid@example.com', password: '🏏'.repeat(19) }, // 76 UTF-8 bytes
      {},
    ];

    for (const payload of cases) {
      const res = await request(app).post('/api/auth/signup').send(payload);
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error');
    }
  });

  it('ignores unauthorized role injection during signup and creates fan account', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Sneaky User',
      email: 'sneaky@example.com',
      password: 'StrongPassword!123',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');

    const stored = await User.findOne({ email: 'sneaky@example.com' });
    expect(stored.role).toBe('fan');
  });

  it('logs in with valid credentials and returns generic 401 for bad password or unknown email', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Login Fan',
      email: 'login@example.com',
      password: 'StrongPassword!123',
    });

    const okRes = await request(app).post('/api/auth/login').send({
      email: '  LOGIN@example.com ',
      password: 'StrongPassword!123',
    });
    expect(okRes.status).toBe(200);
    expect(Object.keys(okRes.body).sort()).toStrictEqual(['token', 'user']);
    expect(okRes.body.user.email).toBe('login@example.com');
    expect(okRes.body.user.role).toBe('fan');
    expect(okRes.body.user).not.toHaveProperty('passwordHash');

    const badPassRes = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'WrongPassword!999',
    });
    const unknownRes = await request(app).post('/api/auth/login').send({
      email: 'unknown@example.com',
      password: 'StrongPassword!123',
    });

    expect(badPassRes.status).toBe(401);
    expect(unknownRes.status).toBe(401);
    expect(badPassRes.body.error).toBe(unknownRes.body.error);
  });

  it('rejects missing, invalid, wrong-secret, and expired JWTs with HTTP 401', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Token Fan',
      email: 'token@example.com',
      password: 'StrongPassword!123',
    });

    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);

    const malformed = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(malformed.status).toBe(401);

    const wrongSecretToken = jwt.sign(
      { sub: signup.body.user.id },
      'wrong-secret-key-that-does-not-match-32-chars',
      { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER, expiresIn: '1h' }
    );
    const wrongSecret = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${wrongSecretToken}`);
    expect(wrongSecret.status).toBe(401);

    const expiredToken = jwt.sign({ sub: signup.body.user.id }, TEST_JWT_SECRET, {
      algorithm: JWT_ALGORITHM,
      issuer: JWT_ISSUER,
      expiresIn: -10,
    });
    const expired = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expired.status).toBe(401);

    const valid = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signup.body.token}`);
    expect(valid.status).toBe(200);
    expect(valid.body.user.id).toBe(signup.body.user.id);
    expect(valid.body.user).not.toHaveProperty('passwordHash');
  });

  it('rejects fan with 403 and accepts admin with 200 via requireRole middleware', async () => {
    const fanSignup = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'fan@example.com',
      password: 'StrongPassword!123',
    });

    const fanDenied = await request(rbacTestApp)
      .get('/admin-check')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);
    expect(fanDenied.status).toBe(403);

    // Seed admin explicitly (never via signup API)
    await seedAdminUser({
      email: 'admin@example.com',
      password: 'AdminPassword!123',
      name: 'Site Admin',
      saltRounds: 10,
    });

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: 'AdminPassword!123',
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');

    const adminAllowed = await request(rbacTestApp)
      .get('/admin-check')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(adminAllowed.status).toBe(200);
    expect(adminAllowed.body.role).toBe('admin');
  });

  it('keeps admin seed idempotent, never resets password, and refuses to promote fans', async () => {
    const first = await seedAdminUser({
      email: 'admin-seed@example.com',
      password: 'OriginalAdminPassword!1',
      name: 'Seeded Admin',
      saltRounds: 10,
    });
    expect(first.status).toBe('created');
    expect(first.user.role).toBe('admin');

    const second = await seedAdminUser({
      email: 'ADMIN-SEED@example.com',
      password: 'DifferentPassword!2',
      name: 'Should Not Overwrite',
      saltRounds: 10,
    });
    expect(second.status).toBe('existing');

    // Original password still works; new password does not
    const oldLogin = await request(app).post('/api/auth/login').send({
      email: 'admin-seed@example.com',
      password: 'OriginalAdminPassword!1',
    });
    const newLogin = await request(app).post('/api/auth/login').send({
      email: 'admin-seed@example.com',
      password: 'DifferentPassword!2',
    });
    expect(oldLogin.status).toBe(200);
    expect(newLogin.status).toBe(401);

    // Existing fan must NOT be silently promoted
    await request(app).post('/api/auth/signup').send({
      name: 'Existing Fan',
      email: 'already-fan@example.com',
      password: 'FanPassword!123',
    });
    await expect(
      seedAdminUser({
        email: 'already-fan@example.com',
        password: 'AdminPassword!123',
        name: 'Promote Attempt',
        saltRounds: 10,
      })
    ).rejects.toThrow(/Refusing to silently promote/);

    const stillFan = await User.findOne({ email: 'already-fan@example.com' });
    expect(stillFan.role).toBe('fan');

    // Test fan seed refuses existing admin email
    await expect(
      seedTestFanUser({
        email: 'admin-seed@example.com',
        password: 'FanPassword!123',
        name: 'Eval Fan',
        saltRounds: 10,
      })
    ).rejects.toThrow(/must not point to an existing admin/);
  });

  it('keeps existing GET /api/health contract intact', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ status: 'ok' });
  });
});
