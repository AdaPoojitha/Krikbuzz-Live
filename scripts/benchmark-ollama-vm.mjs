/**
 * Bounded VM Benchmark for Local Ollama Commentary + Live WebSocket Hub.
 *
 * Run LATER on a student-credit Azure Linux VM after installing Ollama and
 * pulling a small quantized model (e.g., qwen2.5:0.5b, qwen2.5:1.5b, llama3.2:1b).
 *
 * Does NOT install Ollama, does NOT download any model, and does NOT touch production DBs.
 *
 * Usage:
 *   OLLAMA_MODEL=qwen2.5:0.5b node scripts/benchmark-ollama-vm.mjs
 *
 * Optional env vars:
 *   OLLAMA_BASE_URL=http://127.0.0.1:11434
 *   OLLAMA_MODEL=qwen2.5:0.5b
 *   OLLAMA_NUM_CTX=2048
 *   BENCH_DURATION_MS=90000
 *   BENCH_DRAIN_MS=35000
 *   BENCH_WS_CLIENTS=20
 *   BENCH_SIM_INTERVAL_MS=2800
 *   BENCH_BATCH_SIZE=5
 *   BENCH_BATCH_WAIT_MS=13000
 *   BENCH_MONGODB_URI=mongodb://127.0.0.1:27017/krikbuzz_bench?replicaSet=rs0
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { WebSocket } from 'ws';
import { createApp } from '../server/src/app.js';
import { Match } from '../server/src/models/Match.js';
import { Ball } from '../server/src/models/Ball.js';
import { ensureDemoMatch } from '../server/src/services/simulation.service.js';
import { createOllamaService } from '../server/src/services/ollama.service.js';
import { CommentaryWorker } from '../server/src/services/commentary.worker.js';
import { createAiCoordinator } from '../server/src/services/aiCoordinator.js';
import { MatchSimulator } from '../server/src/simulator/matchSimulator.js';
import { createWsHub } from '../server/src/websocket/wsHub.js';
import { matchEventBus } from '../server/src/events/matchEvents.js';

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:0.5b';
const OLLAMA_NUM_CTX = Number(process.env.OLLAMA_NUM_CTX || 2048);
const BENCH_DURATION_MS = Number(process.env.BENCH_DURATION_MS || 90000);
const BENCH_DRAIN_MS = Number(process.env.BENCH_DRAIN_MS || 35000);
const BENCH_WS_CLIENTS = Number(process.env.BENCH_WS_CLIENTS || 20);
const BENCH_SIM_INTERVAL_MS = Number(process.env.BENCH_SIM_INTERVAL_MS || 2800);
const BENCH_BATCH_SIZE = Number(process.env.BENCH_BATCH_SIZE || 5);
const BENCH_BATCH_WAIT_MS = Number(process.env.BENCH_BATCH_WAIT_MS || 13000);
const BENCH_COMMENTARY_MODE = process.env.BENCH_COMMENTARY_MODE || 'constrained';

function readSwapUsedMB() {
  try {
    const raw = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalKb = Number((raw.match(/^SwapTotal:\s+(\d+)/m) || [])[1] || 0);
    const freeKb = Number((raw.match(/^SwapFree:\s+(\d+)/m) || [])[1] || 0);
    return Number(((totalKb - freeKb) / 1024).toFixed(1));
  } catch {
    return 0;
  }
}

function mb(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function checkOllamaReady() {
  let res;
  try {
    res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: AbortSignal.timeout(4000) });
  } catch (err) {
    console.error(`[bench] Ollama not reachable at ${OLLAMA_BASE_URL}: ${err?.message || err}`);
    console.error('[bench] Start Ollama and pull the target model manually before running this benchmark.');
    process.exit(1);
  }
  if (!res.ok) {
    console.error(`[bench] Ollama returned HTTP ${res.status} on /api/tags.`);
    process.exit(1);
  }
  const data = await res.json();
  const installed = (data?.models || []).map((m) => m.name);
  const found = installed.some((name) => name === OLLAMA_MODEL || name.startsWith(`${OLLAMA_MODEL}:`));
  if (!found) {
    console.error(`[bench] Model "${OLLAMA_MODEL}" is not installed in Ollama.`);
    console.error(`[bench] Available models: ${installed.join(', ') || '(none)'}`);
    process.exit(1);
  }
}

async function main() {
  await checkOllamaReady();

  const mongoUri = process.env.BENCH_MONGODB_URI;
  if (!mongoUri) {
    console.error(
      '[bench] Set BENCH_MONGODB_URI to a dedicated EMPTY benchmark database URI (never production!).'
    );
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  await Promise.all([Match.syncIndexes(), Ball.syncIndexes()]);
  await Match.deleteMany({});
  await Ball.deleteMany({});
  await ensureDemoMatch();

  const env = {
    NODE_ENV: 'production',
    PORT: 0,
    JWT_SECRET: 'benchmark-only-ephemeral-secret-key-at-least-32-chars',
    CLIENT_ORIGIN: 'http://127.0.0.1',
  };

  const ollama = createOllamaService({
    baseUrl: OLLAMA_BASE_URL,
    model: OLLAMA_MODEL,
    numCtx: OLLAMA_NUM_CTX,
    timeoutMs: Number(process.env.OLLAMA_TIMEOUT_MS || 25000),
    maxRetries: 1,
  });

  const coordinator = createAiCoordinator({ maxConcurrency: 1 });
  const worker = new CommentaryWorker({
    matchId: 'demo',
    aiService: ollama,
    mode: BENCH_COMMENTARY_MODE,
    eventBus: matchEventBus,
    coordinator,
    batchSize: BENCH_BATCH_SIZE,
    waitMs: BENCH_BATCH_WAIT_MS,
    maxAttempts: 4,
  });

  const app = createApp({ env, ollamaService: ollama });
  const server = http.createServer(app);
  const wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  // Track WebSocket latency & delivery integrity
  const wsClients = [];
  const clientSeqs = [];
  const wsLatenciesMs = [];
  let wsDuplicates = 0;
  let wsOutOfOrder = 0;

  for (let i = 0; i < BENCH_WS_CLIENTS; i++) {
    const seen = new Set();
    let lastSeq = 0;
    clientSeqs.push(seen);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type !== 'ball') return;
      if (seen.has(msg.seq)) {
        wsDuplicates += 1;
        return;
      }
      if (msg.seq < lastSeq) wsOutOfOrder += 1;
      lastSeq = msg.seq;
      seen.add(msg.seq);
      const publishedAt = msg.publishedAt ? new Date(msg.publishedAt).getTime() : Date.now();
      wsLatenciesMs.push(Math.max(0, Date.now() - publishedAt));
    });
    wsClients.push(ws);
  }

  const ballTimes = new Map();
  const commentaryLagsMs = [];
  const onBall = (evt) => {
    const ts = evt?.ball?.timestamp ? new Date(evt.ball.timestamp).getTime() : Date.now();
    ballTimes.set(evt.seq, ts);
  };
  const onCommentary = (evt) => {
    if (evt?.matchId !== 'demo') return;
    const gen = evt?.generatedAt ? new Date(evt.generatedAt).getTime() : Date.now();
    const start = ballTimes.get(evt.seq);
    if (start) commentaryLagsMs.push(Math.max(0, gen - start));
  };
  matchEventBus.on('ball:demo', onBall);
  matchEventBus.on('commentary', onCommentary);

  const memStart = {
    totalMB: mb(os.totalmem()),
    freeMB: mb(os.freemem()),
    nodeRssMB: mb(process.memoryUsage().rss),
  };
  const cpuStart = process.cpuUsage();
  const startedAt = Date.now();

  let minFreeMB = memStart.freeMB;
  let peakNodeRssMB = memStart.nodeRssMB;
  let maxSwapUsedMB = readSwapUsedMB();
  let peakLoad1m = os.loadavg()[0] || 0;
  const resourceTimer = setInterval(() => {
    minFreeMB = Math.min(minFreeMB, mb(os.freemem()));
    peakNodeRssMB = Math.max(peakNodeRssMB, mb(process.memoryUsage().rss));
    maxSwapUsedMB = Math.max(maxSwapUsedMB, readSwapUsedMB());
    peakLoad1m = Math.max(peakLoad1m, os.loadavg()[0] || 0);
  }, 5000);
  if (typeof resourceTimer.unref === 'function') resourceTimer.unref();

  const simulator = new MatchSimulator({
    matchId: 'demo',
    intervalMs: BENCH_SIM_INTERVAL_MS,
  });

  worker.start();
  simulator.start();

  try {
    await delay(BENCH_DURATION_MS);
    await simulator.stop();

    const drainStart = Date.now();
    while (Date.now() - drainStart < BENCH_DRAIN_MS) {
      const snap = await worker.getBacklogStats();
      if (snap.pending === 0 && snap.processing === 0) break;
      await delay(1000);
    }

    clearInterval(resourceTimer);
    const elapsedSec = (Date.now() - startedAt) / 1000;
    const cpuDelta = process.cpuUsage(cpuStart);
    const totalBalls = await Ball.countDocuments({ matchId: 'demo' });
    const backlog = await worker.getBacklogStats();
    const ollamaUsage = ollama.getUsage();

    const sortedWs = [...wsLatenciesMs].sort((a, b) => a - b);
    const expectedDeliveries = totalBalls * BENCH_WS_CLIENTS;
    const actualDeliveries = clientSeqs.reduce((sum, s) => sum + s.size, 0);

    const validatedTotal = backlog.completed + backlog.workerStats.rejectedValidation;
    const factualPassPct =
      validatedTotal > 0 ? Number(((backlog.completed / validatedTotal) * 100).toFixed(1)) : 0;

    const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
    const sampleCommentaries = await Ball.find({ matchId: 'demo', 'commentary.status': 'completed' })
      .sort({ seq: 1 })
      .limit(8)
      .select({
        seq: 1,
        totalRuns: 1,
        extraType: 1,
        wicket: 1,
        'commentary.text': 1,
        'commentary.model': 1,
        'commentary.source': 1,
      })
      .lean();

    // Programmatic fact integrity verification against authoritative DB records
    const allCompleted = await Ball.find({ matchId: 'demo', 'commentary.status': 'completed' })
      .select({ seq: 1, runsOffBat: 1, extras: 1, extraType: 1, wicket: 1, scoreAfter: 1, 'commentary.text': 1 })
      .lean();
    let factCheckPassed = 0;
    let factCheckFailed = 0;
    for (const b of allCompleted) {
      const t = b.commentary?.text || '';
      const scoreToken = `(${b.scoreAfter.runs}/${b.scoreAfter.wickets}, ${b.scoreAfter.overs})`;
      const hasScore = t.includes(scoreToken);
      const wideOk = b.extraType === 'wide' ? /\bwide\b/i.test(t) : !/\bwide\b/i.test(t);
      const noballOk = b.extraType === 'noball' ? /\bno-ball\b/i.test(t) : !/\bno-ball\b/i.test(t);
      const wicketOk = b.wicket?.isWicket ? /WICKET/.test(t) : !/\bwicket\b/i.test(t);
      if (hasScore && wideOk && noballOk && wicketOk) factCheckPassed += 1;
      else factCheckFailed += 1;
    }

    const totalInferenceMs = ollamaUsage.totalDurationMs;
    const dutyCyclePct = elapsedSec > 0 ? Number(((totalInferenceMs / (elapsedSec * 1000)) * 100).toFixed(1)) : 0;

    console.log(
      JSON.stringify(
        {
          host: {
            cpus: os.cpus().length,
            loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
            peakLoad1m: Number(peakLoad1m.toFixed(2)),
            totalRamMB: memStart.totalMB,
            freeRamStartMB: memStart.freeMB,
            freeRamMinMB: minFreeMB,
            maxSwapUsedMB,
            nodeRssStartMB: memStart.nodeRssMB,
            nodeRssPeakMB: peakNodeRssMB,
            nodeCpuUserSec: Number((cpuDelta.user / 1e6).toFixed(2)),
            nodeCpuSysSec: Number((cpuDelta.system / 1e6).toFixed(2)),
            elapsedSec: Number(elapsedSec.toFixed(1)),
          },
          ollama: {
            model: OLLAMA_MODEL,
            mode: BENCH_COMMENTARY_MODE,
            numCtx: OLLAMA_NUM_CTX,
            ...ollamaUsage,
            avgMsPerRequest:
              ollamaUsage.requests > 0
                ? Math.round(ollamaUsage.totalDurationMs / ollamaUsage.requests)
                : 0,
            inferenceDutyCyclePct: dutyCyclePct,
          },
          commentary: {
            totalBalls,
            completed: backlog.completed,
            pending: backlog.pending,
            processing: backlog.processing,
            failed: backlog.failed,
            completionPct:
              totalBalls > 0 ? Number(((backlog.completed / totalBalls) * 100).toFixed(1)) : 0,
            factualValidationPassPct: factualPassPct,
            rejectedValidation: backlog.workerStats.rejectedValidation,
            programmaticFactCheckPassed: factCheckPassed,
            programmaticFactCheckFailed: factCheckFailed,
            avgBallsPerBatch: backlog.workerStats.avgBallsPerBatch,
            batchSizeDistribution: backlog.workerStats.batchSizeDistribution,
            errorCounts: backlog.workerStats.errorCounts,
            lagMs: {
              avg: avg(commentaryLagsMs),
              max: commentaryLagsMs.length ? Math.max(...commentaryLagsMs) : 0,
            },
          },
          websocket: {
            clients: BENCH_WS_CLIENTS,
            expectedDeliveries,
            actualDeliveries,
            missing: Math.max(0, expectedDeliveries - actualDeliveries),
            duplicates: wsDuplicates,
            outOfOrder: wsOutOfOrder,
            latencyMs: {
              min: sortedWs[0] ?? 0,
              avg: avg(sortedWs),
              p50: percentile(sortedWs, 50),
              p95: percentile(sortedWs, 95),
              max: sortedWs[sortedWs.length - 1] ?? 0,
            },
          },
          sampleCommentaries: sampleCommentaries.map((s) => ({
            seq: s.seq,
            totalRuns: s.totalRuns,
            extraType: s.extraType,
            isWicket: Boolean(s.wicket?.isWicket),
            model: s.commentary?.model,
            source: s.commentary?.source,
            text: s.commentary?.text,
          })),
        },
        null,
        2
      )
    );
  } finally {
    clearInterval(resourceTimer);
    matchEventBus.off('ball:demo', onBall);
    matchEventBus.off('commentary', onCommentary);
    for (const ws of wsClients) ws.close();
    await simulator.stop();
    await worker.stop();
    await wsHub.close();
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[bench] Failed:', err?.message || err);
  process.exit(1);
});
