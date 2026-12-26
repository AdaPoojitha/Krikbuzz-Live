import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { WebSocket } from 'ws';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../server/src/app.js';
import { User } from '../server/src/models/User.js';
import { Match } from '../server/src/models/Match.js';
import { Ball } from '../server/src/models/Ball.js';
import { Prediction } from '../server/src/models/Prediction.js';
import { ensureDemoMatch, simulateNextDelivery } from '../server/src/services/simulation.service.js';
import {
  settleOverPredictions,
  recoverPendingPredictions,
  attachPredictionLifecycleListeners,
} from '../server/src/services/prediction.service.js';
import { createWsHub } from '../server/src/websocket/wsHub.js';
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
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

const TEST_ENV = {
  NODE_ENV: 'test',
  PORT: 0,
  JWT_SECRET: 'phase5-test-jwt-secret-key-at-least-32-chars-long',
  JWT_EXPIRES_IN: '24h',
  BCRYPT_SALT_ROUNDS: 10,
  CLIENT_ORIGIN: 'http://localhost:5173',
};

let replSet;
let app;

beforeAll(async () => {
  const systemBinary = findLocalMongodBinary();
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: systemBinary ? { systemBinary } : undefined,
  });
  await mongoose.connect(replSet.getUri());
  await Promise.all([
    User.syncIndexes(),
    Match.syncIndexes(),
    Ball.syncIndexes(),
    Prediction.syncIndexes(),
  ]);
  app = createApp({ env: TEST_ENV });
}, 45000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Prediction.deleteMany({}),
  ]);
  await ensureDemoMatch();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

async function signupFan(name, email) {
  const res = await request(app).post('/api/auth/signup').send({
    name,
    email,
    password: 'StrongPassword!123',
  });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

describe('Phase 5 Predictions & Live Leaderboard (isolated MongoMemoryReplSet)', () => {
  it('accepts valid prediction, ignores client-supplied privileges, and rejects 401/400/404', async () => {
    const fan = await signupFan('Aarav', 'aarav@example.com');

    // Missing auth -> 401
    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    // Invalid bucket / innings / distant over -> 400
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 1, bucket: '12-20' })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 3, over: 1, bucket: '0-5' })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 3, bucket: '0-5' })
      ).status
    ).toBe(400);

    // Unknown match -> 404
    const missing = await request(app)
      .post('/api/matches/unknown/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(missing.status).toBe(404);

    // Valid prediction (with forged client fields ignored)
    const ok = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({
        innings: 1,
        over: 1,
        bucket: '6-10',
        points: 999,
        cycleId: 'fake-cycle',
        userId: 'fake-user',
      });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction).toMatchObject({
      userId: fan.user.id,
      matchId: 'demo',
      cycleId: 'demo-c1',
      innings: 1,
      over: 1,
      bucket: '6-10',
      status: 'pending',
      points: 0,
    });
  });

  it('rejects duplicate predictions and concurrent duplicate submissions with HTTP 409', async () => {
    const fan = await signupFan('Priya', 'priya@example.com');
    const payload = { innings: 1, over: 1, bucket: '0-5' };

    const responses = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send(payload),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send(payload),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send(payload),
    ]);

    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toStrictEqual([201, 409, 409]);
    expect(responses.find((r) => r.status === 409).body).toBeDefined();
    expect(await Prediction.countDocuments({})).toBe(1);
  });

  it('locks predictions on first delivery including wide or no-ball and serializes concurrency races', async () => {
    const fan = await signupFan('Karan', 'karan@example.com');

    // Wide locks over 1 immediately!
    await simulateNextDelivery('demo', { outcome: 'wide' });
    const afterWide = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(afterWide.status).toBe(409);
    expect(afterWide.body.error).toMatch(/locked/i);

    // Next eligible over is 2; race prediction for over 2 against completing over 1 + starting over 2 with no-ball
    for (let i = 0; i < 6; i++) {
      await simulateNextDelivery('demo', { outcome: 'dot' });
    }
    // Over 2 has not started yet; race no-ball (starts over 2) with prediction for over 2
    const [simRes, predRes] = await Promise.all([
      simulateNextDelivery('demo', { outcome: 'noball' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 2, bucket: '0-5' }),
    ]);
    expect(simRes.ball.over).toBe(2);
    expect(simRes.ball.extraType).toBe('noball');
    // Either prediction won the mutex before the no-ball (201) OR lost and was locked (409).
    expect([201, 409]).toContain(predRes.status);

    // Subsequent submission for over 2 MUST be locked (409)
    const fan2 = await signupFan('Meera', 'meera@example.com');
    const afterNoball = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(afterNoball.status).toBe(409);
  });

  it('settles over including extras, prevents double settlement, ranks deterministically, and broadcasts live leaderboard without consuming ball seq', async () => {
    const server = http.createServer(app);
    const wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws', heartbeatMs: 5000 });
    const detach = attachPredictionLifecycleListeners(matchEventBus);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const wsUrl = `ws://127.0.0.1:${server.address().port}/ws?matchId=demo&since=0`;

    const wsMessages = [];
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve) => ws.once('open', resolve));
    ws.on('message', (data) => wsMessages.push(JSON.parse(data.toString())));

    try {
      // Empty leaderboard initially
      const emptyLb = await request(app).get('/api/matches/demo/leaderboard');
      expect(emptyLb.status).toBe(200);
      expect(emptyLb.body.leaderboard).toStrictEqual([]);

      const fanA = await signupFan('Ananya', 'ananya@example.com');
      const fanB = await signupFan('Vikram', 'vikram@example.com');
      const fanC = await signupFan('Dev', 'dev@example.com');

      // Predictions for Over 1
      await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanA.token}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }); // exact (10)
      await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanB.token}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }); // adjacent (3)
      await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanC.token}`)
        .send({ innings: 1, over: 1, bucket: '11+' }); // adjacent (3)

      // Over 1: wide (1) + noball (1) + four (4) + 5 dots (0) = 6 total runs -> bucket '6-10'!
      await simulateNextDelivery('demo', { outcome: 'wide' });
      await simulateNextDelivery('demo', { outcome: 'noball' });
      await simulateNextDelivery('demo', { outcome: 'four' });
      for (let i = 0; i < 5; i++) {
        await simulateNextDelivery('demo', { outcome: 'dot' });
      }

      // Wait briefly for non-blocking setImmediate settlement & WS leaderboard broadcast
      const waitStart = Date.now();
      while (!wsMessages.some((m) => m.type === 'leaderboard') && Date.now() - waitStart < 3000) {
        await delay(25);
      }

      // Concurrent duplicate settlement attempts must NOT double score!
      await Promise.all([
        settleOverPredictions({ matchId: 'demo', cycleId: 'demo-c1', innings: 1, over: 1, eventBus: null }),
        settleOverPredictions({ matchId: 'demo', cycleId: 'demo-c1', innings: 1, over: 1, eventBus: null }),
      ]);

      const lbRes = await request(app).get('/api/matches/demo/leaderboard');
      expect(lbRes.status).toBe(200);
      expect(lbRes.body.leaderboard).toHaveLength(3);
      expect(lbRes.body.leaderboard[0]).toMatchObject({
        rank: 1,
        userId: fanA.user.id,
        name: 'Ananya',
        points: 10,
        totalPredictions: 1,
        correctPredictions: 1,
      });
      // Tie-break on points (3) -> userId ASC
      const expectedSecond = [fanB.user.id, fanC.user.id].sort()[0];
      expect(lbRes.body.leaderboard[1].userId).toBe(expectedSecond);
      expect(lbRes.body.leaderboard[1].points).toBe(3);
      expect(lbRes.body.leaderboard[2].points).toBe(3);

      // No sensitive fields exposed
      for (const entry of lbRes.body.leaderboard) {
        expect(entry).not.toHaveProperty('email');
        expect(entry).not.toHaveProperty('passwordHash');
      }

      // Verify live WS received leaderboard AND ball seq numbers are untouched [1..8]
      const lbEvt = wsMessages.find((m) => m.type === 'leaderboard');
      expect(lbEvt).toBeDefined();
      expect(lbEvt.matchId).toBe('demo');
      expect(lbEvt.leaderboard[0].points).toBe(10);

      const ballSeqs = wsMessages.filter((m) => m.type === 'ball').map((m) => m.seq);
      expect(ballSeqs).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    } finally {
      ws.close();
      detach();
      await wsHub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('recovers unsettled completed overs after restart, voids incomplete final over, and allows new cycle predictions independently', async () => {
    const fan = await signupFan('Kabir', 'kabir@example.com');

    // Submit prediction for Over 1 in cycle 1
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });

    // Over 1 ends with 6 wickets down (4 wickets left) -> score 0 runs -> '0-5' -> 10 pts
    for (let i = 0; i < 6; i++) {
      await simulateNextDelivery('demo', { outcome: 'wicket', dismissalType: 'bowled' });
    }
    const beforeRecovery = await Prediction.findOne({ userId: fan.user.id });
    expect(beforeRecovery.status).toBe('pending');

    // Restart recovery settles completed Over 1 (0 runs -> '0-5' -> 10 pts)
    const rec1 = await recoverPendingPredictions('demo', { eventBus: null });
    expect(rec1.settledTotal).toBe(1);
    const afterRecovery = await Prediction.findOne({ userId: fan.user.id });
    expect(afterRecovery).toMatchObject({ status: 'settled', actualRuns: 0, actualBucket: '0-5', points: 10 });

    // Submit prediction for Over 2, then lose remaining 4 wickets inside Over 2 (incomplete final over: 4 legal balls!)
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    for (let i = 0; i < 4; i++) {
      await simulateNextDelivery('demo', { outcome: 'wicket', dismissalType: 'caught' });
    }
    // Recovery voids the incomplete Over 2 prediction (0 pts)
    const rec2 = await recoverPendingPredictions('demo', { eventBus: null });
    expect(rec2.voidedTotal).toBe(1);
    const voided = await Prediction.findOne({ userId: fan.user.id, cycleId: 'demo-c1', innings: 1, over: 2 });
    expect(voided).toMatchObject({ status: 'void', points: 0 });

    // Chase finishes cycle 1 immediately (target = 1, four wins it) -> enters cycle 2 (demo-c2)
    await simulateNextDelivery('demo', { outcome: 'four' });
    // New cycle predictions for (innings 1, over 1) MUST be accepted independently!
    const cycle2Pred = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(cycle2Pred.status).toBe(201);
    expect(cycle2Pred.body.prediction.cycleId).toBe('demo-c2');

    // Old cycle prediction cannot interfere; cumulative leaderboard still has 10 pts (void excluded)
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.body.leaderboard[0]).toMatchObject({ points: 10, totalPredictions: 1, correctPredictions: 1 });
  });
});
