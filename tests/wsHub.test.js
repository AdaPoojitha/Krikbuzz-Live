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
import { Match } from '../server/src/models/Match.js';
import { Ball } from '../server/src/models/Ball.js';
import { createInitialDemoMatch } from '../server/src/utils/scoringEngine.js';
import { ensureDemoMatch, simulateNextDelivery } from '../server/src/services/simulation.service.js';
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

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'ball') {
        messages.push(msg);
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', (err) => reject(err));
  });
}

function expectUpgradeRejected(url, expectedStatus) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let settled = false;
    ws.once('unexpected-response', (_req, res) => {
      settled = true;
      res.resume();
      try {
        expect(res.statusCode).toBe(expectedStatus);
        resolve(res.statusCode);
      } catch (err) {
        reject(err);
      }
    });
    ws.once('open', () => {
      if (!settled) {
        ws.close();
        reject(new Error(`Expected upgrade HTTP ${expectedStatus}, but socket opened`));
      }
    });
    ws.once('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

async function waitForCount(arr, count, timeoutMs = 4000) {
  const start = Date.now();
  while (arr.length < count && Date.now() - start < timeoutMs) {
    await delay(25);
  }
  return arr;
}

const TEST_ENV = {
  NODE_ENV: 'test',
  PORT: 0,
  JWT_SECRET: 'phase4-ws-test-jwt-secret-key-at-least-32-chars',
  CLIENT_ORIGIN: 'http://localhost:5173',
};

let replSet;
let app;
let server;
let wsHub;
let port;
let wsBase;

beforeAll(async () => {
  const systemBinary = findLocalMongodBinary();
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: systemBinary ? { systemBinary } : undefined,
  });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Match.syncIndexes(), Ball.syncIndexes()]);
  app = createApp({ env: TEST_ENV });
}, 45000);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await ensureDemoMatch();

  server = http.createServer(app);
  wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws', heartbeatMs: 120 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  wsBase = `ws://127.0.0.1:${port}/ws`;
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

async function tearDownServer() {
  if (wsHub) {
    await wsHub.close();
    wsHub = null;
  }
  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Phase 4 Native WebSocket Hub & Replay (isolated MongoMemoryReplSet)', () => {
  it('connects publicly without a token and delivers exact ball JSON shape with top-level integer seq', async () => {
    const client = await openWs(`${wsBase}?matchId=demo`);
    try {
      await simulateNextDelivery('demo', { outcome: 'four' });
      await waitForCount(client.messages, 1);

      expect(client.messages).toHaveLength(1);
      const msg = client.messages[0];
      expect(msg.type).toBe('ball');
      expect(msg.matchId).toBe('demo');
      expect(Number.isInteger(msg.seq)).toBe(true);
      expect(msg.seq).toBe(1);
      expect(msg.runsOffBat).toBe(4);
      expect(msg.scoreAfter.runs).toBe(4);
    } finally {
      client.ws.close();
      await tearDownServer();
    }
  });

  it('rejects unknown match (404), missing matchId (400), and invalid since (400)', async () => {
    try {
      await expectUpgradeRejected(`${wsBase}?matchId=unknown`, 404);
      await expectUpgradeRejected(`${wsBase}`, 400);
      await expectUpgradeRejected(`${wsBase}?matchId=demo&since=-1`, 400);
      await expectUpgradeRejected(`${wsBase}?matchId=demo&since=abc`, 400);
      await expectUpgradeRejected(`${wsBase}?matchId=demo&since=1.5`, 400);
    } finally {
      await tearDownServer();
    }
  });

  it('broadcasts one committed delivery to multiple clients in increasing order and isolates matches', async () => {
    // Seed a second match for isolation check
    const other = createInitialDemoMatch({ cycleNumber: 1, lastSeq: 0 });
    other.matchId = 'other';
    await Match.create(other);

    const demoA = await openWs(`${wsBase}?matchId=demo`);
    const demoB = await openWs(`${wsBase}?matchId=demo`);
    const otherC = await openWs(`${wsBase}?matchId=other`);

    try {
      for (let i = 0; i < 4; i++) {
        await simulateNextDelivery('demo', { outcome: 'single' });
      }
      await simulateNextDelivery('other', { outcome: 'six' });

      await waitForCount(demoA.messages, 4);
      await waitForCount(demoB.messages, 4);
      await waitForCount(otherC.messages, 1);

      expect(demoA.messages.map((m) => m.seq)).toStrictEqual([1, 2, 3, 4]);
      expect(demoB.messages.map((m) => m.seq)).toStrictEqual([1, 2, 3, 4]);
      expect(otherC.messages.map((m) => m.seq)).toStrictEqual([1]);
      expect(otherC.messages[0].matchId).toBe('other');
      expect(otherC.messages[0].runsOffBat).toBe(6);
    } finally {
      demoA.ws.close();
      demoB.ws.close();
      otherC.ws.close();
      await tearDownServer();
    }
  });

  it('replays missed deliveries in order on reconnect without gaps or duplicates', async () => {
    for (let i = 0; i < 5; i++) {
      await simulateNextDelivery('demo', { outcome: 'single' });
    }

    const client = await openWs(`${wsBase}?matchId=demo&since=2`);
    try {
      await waitForCount(client.messages, 3);
      expect(client.messages.map((m) => m.seq)).toStrictEqual([3, 4, 5]);

      // Live delivery follows cleanly
      await simulateNextDelivery('demo', { outcome: 'four' });
      await waitForCount(client.messages, 4);
      expect(client.messages.map((m) => m.seq)).toStrictEqual([3, 4, 5, 6]);
    } finally {
      client.ws.close();
      await tearDownServer();
    }
  });

  it('adversarial replay/live race: buffers live balls committed mid-replay with zero duplicates or gaps', async () => {
    for (let i = 0; i < 5; i++) {
      await simulateNextDelivery('demo', { outcome: 'dot' });
    }

    // Create a custom slow replay hub that pauses mid-cursor while new balls commit live.
    await tearDownServer();
    server = http.createServer(app);
    wsHub = createWsHub({
      server,
      eventBus: matchEventBus,
      path: '/ws',
      heartbeatMs: 5000,
      replayQueryFn: (matchId, sinceSeq, highWaterSeq) => {
        async function* slowGen() {
          const docs = await Ball.find({
            matchId,
            seq: { $gt: sinceSeq, $lte: highWaterSeq },
          })
            .sort({ seq: 1 })
            .lean();
          for (const doc of docs) {
            if (doc.seq === 3) {
              // Commit balls 6, 7, 8 while client is still mid-replay!
              await simulateNextDelivery('demo', { outcome: 'single' });
              await simulateNextDelivery('demo', { outcome: 'double' });
              await simulateNextDelivery('demo', { outcome: 'four' });
            }
            await delay(20);
            yield doc;
          }
        }
        return slowGen();
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const raceWsBase = `ws://127.0.0.1:${server.address().port}/ws`;

    const client = await openWs(`${raceWsBase}?matchId=demo&since=1`);
    try {
      await waitForCount(client.messages, 7, 5000);
      // One more live ball after transition
      await simulateNextDelivery('demo', { outcome: 'six' });
      await waitForCount(client.messages, 8, 5000);

      expect(client.messages.map((m) => m.seq)).toStrictEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    } finally {
      client.ws.close();
      await tearDownServer();
    }
  });

  it('cleans up subscriptions on disconnect and enforces buffer backpressure limit safely', async () => {
    const c1 = await openWs(`${wsBase}?matchId=demo`);
    await delay(50);
    expect(wsHub.getStats().totalClients).toBe(1);

    c1.ws.close();
    await delay(100);
    expect(wsHub.getStats().totalClients).toBe(0);

    // Backpressure test: seed 1 ball so replayQueryFn executes and stalls while 2 live events arrive.
    await simulateNextDelivery('demo', { outcome: 'single' });
    await tearDownServer();
    server = http.createServer(app);
    wsHub = createWsHub({
      server,
      eventBus: matchEventBus,
      path: '/ws',
      maxBufferMessages: 1,
      replayQueryFn: () => {
        async function* stalledGen() {
          await delay(300);
          return;
        }
        return stalledGen();
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const bpUrl = `ws://127.0.0.1:${server.address().port}/ws?matchId=demo&since=0`;

    const closeCodePromise = new Promise((resolve) => {
      const ws = new WebSocket(bpUrl);
      ws.once('open', async () => {
        await delay(30);
        // Push 2 live events while replay is stalled (buffer limit = 1)
        await simulateNextDelivery('demo', { outcome: 'dot' });
        await simulateNextDelivery('demo', { outcome: 'dot' });
      });
      ws.once('close', (code) => resolve(code));
    });

    try {
      const closeCode = await closeCodePromise;
      expect(closeCode).toBe(1013);
      expect(wsHub.getStats().totalClients).toBe(0);
    } finally {
      await tearDownServer();
    }
  });

  it('supports heartbeat ping/pong, graceful shutdown, and server restart catch-up + REST regression', async () => {
    // 1. Live client stays open through multiple heartbeat ticks (heartbeatMs=120)
    const c1 = await openWs(`${wsBase}?matchId=demo`);
    await delay(320);
    expect(c1.ws.readyState).toBe(WebSocket.OPEN);

    await simulateNextDelivery('demo', { outcome: 'single' });
    await simulateNextDelivery('demo', { outcome: 'double' });
    await waitForCount(c1.messages, 2);
    expect(c1.messages.map((m) => m.seq)).toStrictEqual([1, 2]);

    // 2. Graceful shutdown closes active client with 1001
    const closedCode = await new Promise((resolve) => {
      c1.ws.once('close', (code) => resolve(code));
      tearDownServer();
    });
    expect(closedCode).toBe(1001);

    // 3. Restart server, commit balls while offline, reconnect with since=2
    await ensureDemoMatch();
    server = http.createServer(app);
    wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws', heartbeatMs: 5000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const restartPort = server.address().port;

    await simulateNextDelivery('demo', { outcome: 'four' });
    await simulateNextDelivery('demo', { outcome: 'six' });

    const c2 = await openWs(`ws://127.0.0.1:${restartPort}/ws?matchId=demo&since=2`);
    try {
      await waitForCount(c2.messages, 2);
      expect(c2.messages.map((m) => m.seq)).toStrictEqual([3, 4]);

      // REST replay regression still matches exact { balls: [...] } contract
      const restReplay = await request(app).get('/api/matches/demo/balls?since=1');
      expect(restReplay.status).toBe(200);
      expect(restReplay.body.balls.map((b) => b.seq)).toStrictEqual([2, 3, 4]);
    } finally {
      c2.ws.close();
      await tearDownServer();
    }
  });
});
