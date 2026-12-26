import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../server/src/app.js';
import { User } from '../server/src/models/User.js';
import { Match } from '../server/src/models/Match.js';
import { Ball } from '../server/src/models/Ball.js';
import { ensureDemoMatch, simulateNextDelivery } from '../server/src/services/simulation.service.js';
import { MatchSimulator } from '../server/src/simulator/matchSimulator.js';
import { seedAdminUser } from '../server/src/scripts/seedAdmin.js';
import { matchEventBus } from '../server/src/events/matchEvents.js';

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

const TEST_JWT_SECRET = 'phase3-test-jwt-secret-key-at-least-32-chars-long';
const TEST_ENV = {
  NODE_ENV: 'test',
  PORT: 5000,
  JWT_SECRET: TEST_JWT_SECRET,
  JWT_EXPIRES_IN: '24h',
  BCRYPT_SALT_ROUNDS: 10,
  CLIENT_ORIGIN: 'http://localhost:5173',
};

let replSet;
let app;

// Real isolated single-node replica set so MongoDB transactions execute authentically.
beforeAll(async () => {
  const systemBinary = findLocalMongodBinary();
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: systemBinary ? { systemBinary } : undefined,
  });
  await mongoose.connect(replSet.getUri());
  await Promise.all([User.syncIndexes(), Match.syncIndexes(), Ball.syncIndexes()]);
  app = createApp({ env: TEST_ENV });
}, 45000);

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Match.deleteMany({}), Ball.deleteMany({})]);
  await ensureDemoMatch();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) {
    await replSet.stop();
  }
});

describe('Phase 3 Persistent Simulation & APIs (isolated MongoMemoryReplSet)', () => {
  it('GET /api/matches returns the demo match publicly', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    const demo = res.body.matches.find((m) => m.matchId === 'demo');
    expect(demo).toBeDefined();
    expect(demo.simulated).toBe(true);
    expect(demo.teams.home.name).toBe('India');
    expect(demo.teams.away.name).toBe('Australia');
  });

  it('persists deliveries atomically, returns ordered missed balls with ?since=<seq>, and validates since', async () => {
    for (let i = 0; i < 5; i++) {
      await simulateNextDelivery('demo', { outcome: 'single' });
    }

    // Missing `since` defaults to 0 (returns all balls)
    const allRes = await request(app).get('/api/matches/demo/balls');
    expect(allRes.status).toBe(200);
    expect(allRes.body.balls.map((b) => b.seq)).toStrictEqual([1, 2, 3, 4, 5]);

    // Replay after seq=2 returns 3, 4, 5 in ascending order
    const replayRes = await request(app).get('/api/matches/demo/balls?since=2');
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.balls.map((b) => b.seq)).toStrictEqual([3, 4, 5]);
    expect(replayRes.body.balls[0].type).toBe('ball');

    // Invalid `since` rejected with 400
    for (const bad of ['-1', '1.5', 'abc', '9999999999999999999999']) {
      const badRes = await request(app).get(`/api/matches/demo/balls?since=${bad}`);
      expect(badRes.status).toBe(400);
    }

    // Unknown match returns 404
    const missingRes = await request(app).get('/api/matches/nonexistent/balls?since=0');
    expect(missingRes.status).toBe(404);
  });

  it('prevents duplicates or sequence gaps under concurrent simulation calls', async () => {
    const results = await Promise.all([
      simulateNextDelivery('demo', { outcome: 'single' }),
      simulateNextDelivery('demo', { outcome: 'double' }),
      simulateNextDelivery('demo', { outcome: 'four' }),
      simulateNextDelivery('demo', { outcome: 'dot' }),
      simulateNextDelivery('demo', { outcome: 'six' }),
      simulateNextDelivery('demo', { outcome: 'wide' }),
    ]);

    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    expect(seqs).toStrictEqual([1, 2, 3, 4, 5, 6]);

    const stored = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
    expect(stored.map((b) => b.seq)).toStrictEqual([1, 2, 3, 4, 5, 6]);

    const matchDoc = await Match.findOne({ matchId: 'demo' }).lean();
    expect(matchDoc.lastSeq).toBe(6);
    expect(matchDoc.score.runs).toBe(14); // 1 + 2 + 4 + 0 + 6 + 1
  });

  it('persists sequence numbers across simulated server restarts (ensureDemoMatch does not reset)', async () => {
    await simulateNextDelivery('demo', { outcome: 'four' });
    await simulateNextDelivery('demo', { outcome: 'six' });

    // Simulate restart calling ensureDemoMatch() again
    const recovered = await ensureDemoMatch();
    expect(recovered.lastSeq).toBe(2);
    expect(recovered.score.runs).toBe(10);

    const next = await simulateNextDelivery('demo', { outcome: 'single' });
    expect(next.ball.seq).toBe(3);
    expect(next.match.score.runs).toBe(11);
  });

  it('does not emit any event if persistence transaction fails/aborts', async () => {
    // Seed an existing Ball at seq=1 to force a unique-index collision inside the transaction
    const matchDoc = await Match.findOne({ matchId: 'demo' });
    await Ball.create({
      matchId: 'demo',
      seq: 1,
      cycleId: matchDoc.cycleId,
      cycleNumber: matchDoc.cycleNumber,
      innings: 1,
      over: 1,
      delivery: 1,
      legal: true,
      batter: matchDoc.striker,
      bowler: matchDoc.currentBowler,
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      wicket: { isWicket: false, type: null, batterOut: null },
      scoreAfter: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 0, innings: 1, target: null },
    });

    const emitted = [];
    const onBall = (evt) => emitted.push(evt);
    matchEventBus.on('ball', onBall);

    try {
      await expect(simulateNextDelivery('demo', { outcome: 'four' })).rejects.toThrow();
      expect(emitted).toHaveLength(0);
      // Match state was rolled back atomically
      const unchangedMatch = await Match.findOne({ matchId: 'demo' }).lean();
      expect(unchangedMatch.lastSeq).toBe(0);
      expect(unchangedMatch.score.runs).toBe(0);
    } finally {
      matchEventBus.off('ball', onBall);
    }
  });

  it('enforces auth & roles on POST /api/matches/:id/simulate (401 / 403 / 201 / 404)', async () => {
    const noToken = await request(app).post('/api/matches/demo/simulate');
    expect(noToken.status).toBe(401);

    const fanRes = await request(app).post('/api/auth/signup').send({
      name: 'Fan User',
      email: 'sim-fan@example.com',
      password: 'StrongPassword!123',
    });
    const fanAttempt = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanRes.body.token}`);
    expect(fanAttempt.status).toBe(403);

    await seedAdminUser({
      email: 'sim-admin@example.com',
      password: 'AdminPassword!123',
      name: 'Sim Admin',
      saltRounds: 10,
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'sim-admin@example.com',
      password: 'AdminPassword!123',
    });

    const adminSim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ outcome: 'four' });
    expect(adminSim.status).toBe(201);
    expect(adminSim.body.ball.seq).toBe(1);
    expect(adminSim.body.ball.runsOffBat).toBe(4);
    expect(adminSim.body.match.score.runs).toBe(4);

    const badOutcome = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ outcome: 'eight' });
    expect(badOutcome.status).toBe(400);

    const unknownMatch = await request(app)
      .post('/api/matches/missing/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(unknownMatch.status).toBe(404);
  });

  it('automatically generates consecutive deliveries continuously via MatchSimulator', async () => {
    const sim = new MatchSimulator({ matchId: 'demo', intervalMs: 120 });
    sim.start();
    try {
      await delay(550);
    } finally {
      await sim.stop();
    }

    const balls = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
    expect(balls.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < balls.length; i++) {
      expect(balls[i].seq).toBe(i + 1);
    }
  });
});
