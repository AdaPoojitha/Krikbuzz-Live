import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');

function parseArgs(argv) {
  const opts = {
    url: process.env.LOAD_TEST_URL || 'http://127.0.0.1:5000',
    matchId: process.env.LOAD_TEST_MATCH_ID || 'demo',
    clients: Number(process.env.LOAD_TEST_CLIENTS || 50),
    deliveries: Number(process.env.LOAD_TEST_DELIVERIES || 20),
    timeoutMs: Number(process.env.LOAD_TEST_TIMEOUT_MS || 90000),
    reconnectCount: Number(process.env.LOAD_TEST_RECONNECT_COUNT || 10),
    reconnectWaitBalls: Number(process.env.LOAD_TEST_RECONNECT_BALLS || 5),
    skipReconnect: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (arg === '--match' && argv[i + 1]) opts.matchId = argv[++i];
    else if (arg === '--clients' && argv[i + 1]) opts.clients = Number(argv[++i]);
    else if (arg === '--deliveries' && argv[i + 1]) opts.deliveries = Number(argv[++i]);
    else if (arg === '--timeout' && argv[i + 1]) opts.timeoutMs = Number(argv[++i]);
    else if (arg === '--reconnect-count' && argv[i + 1]) opts.reconnectCount = Number(argv[++i]);
    else if (arg === '--skip-reconnect') opts.skipReconnect = true;
  }
  return opts;
}

function toWsUrl(baseHttpUrl, matchId, since) {
  const u = new URL(baseHttpUrl);
  const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${u.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function connectClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const state = {
      ws,
      received: [],
      seqs: new Set(),
      duplicates: 0,
      latenciesMs: [],
      lastSeq: 0,
    };

    ws.on('message', (data) => {
      const receivedAt = Date.now();
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg?.type !== 'ball' || !Number.isInteger(msg.seq)) return;

      if (state.seqs.has(msg.seq)) {
        state.duplicates += 1;
        return;
      }
      state.seqs.add(msg.seq);
      state.received.push({ seq: msg.seq, receivedAt, publishedAt: msg.publishedAt ?? null });
      if (msg.seq > state.lastSeq) state.lastSeq = msg.seq;
      if (typeof msg.publishedAt === 'number') {
        state.latenciesMs.push(Math.max(0, receivedAt - msg.publishedAt));
      }
    });

    ws.once('open', () => resolve(state));
    ws.once('error', (err) => reject(err));
  });
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const isLocal = /^(http:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?/.test(opts.url);

  // Establish common live baseline seq from REST snapshot.
  const matchRes = await fetch(`${opts.url.replace(/\/$/, '')}/api/matches`);
  if (!matchRes.ok) {
    throw new Error(`Failed to fetch /api/matches: HTTP ${matchRes.status}`);
  }
  const matchData = await matchRes.json();
  const targetMatch = (matchData.matches || []).find((m) => m.matchId === opts.matchId);
  if (!targetMatch) {
    throw new Error(`Match "${opts.matchId}" not found on ${opts.url}`);
  }
  const baselineSeq = targetMatch.lastSeq;
  const targetEndSeq = baselineSeq + opts.deliveries;
  const wsUrl = toWsUrl(opts.url, opts.matchId, baselineSeq);

  const clients = await Promise.all(
    Array.from({ length: opts.clients }, () => connectClient(wsUrl))
  );

  // Observe >= opts.deliveries consecutive committed balls across ALL clients.
  const startWait = Date.now();
  while (Date.now() - startWait < opts.timeoutMs) {
    const done = clients.every((c) => {
      for (let s = baselineSeq + 1; s <= targetEndSeq; s++) {
        if (!c.seqs.has(s)) return false;
      }
      return true;
    });
    if (done) break;
    await delay(100);
  }

  let totalReceived = 0;
  let totalMissing = 0;
  let totalDuplicates = 0;
  let outOfOrder = 0;
  const allLatencies = [];

  for (const c of clients) {
    totalDuplicates += c.duplicates;
    const expectedWindow = c.received.filter((m) => m.seq > baselineSeq && m.seq <= targetEndSeq);
    totalReceived += expectedWindow.length;
    totalMissing += opts.deliveries - expectedWindow.length;
    for (let i = 1; i < expectedWindow.length; i++) {
      if (expectedWindow[i].seq <= expectedWindow[i - 1].seq) {
        outOfOrder += 1;
      }
    }
    allLatencies.push(...c.latenciesMs);
  }

  allLatencies.sort((a, b) => a - b);
  const over1000 = allLatencies.filter((l) => l > 1000).length;
  const avgLatency =
    allLatencies.length > 0
      ? Number((allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length).toFixed(2))
      : null;

  const summary = {
    config: opts,
    clockSyncNote: isLocal
      ? 'Same-host local run: publishedAt -> receivedAt reflects true server-publication-to-client-receipt latency.'
      : 'Remote host run: client/server clocks may differ; do not treat cross-host timestamp deltas as exact latency.',
    liveFanout: {
      baselineSeq,
      targetEndSeq,
      connectedClients: clients.length,
      expectedDeliveries: opts.clients * opts.deliveries,
      totalReceived,
      totalMissing,
      totalDuplicates,
      outOfOrder,
      latencySamples: allLatencies.length,
      latencyMs: {
        min: allLatencies[0] ?? null,
        avg: avgLatency,
        p50: percentile(allLatencies, 50),
        p95: percentile(allLatencies, 95),
        max: allLatencies[allLatencies.length - 1] ?? null,
      },
      over1000msCount: over1000,
    },
  };

  // Optional reconnection load check while healthy clients continue live.
  if (!opts.skipReconnect && opts.reconnectCount > 0 && opts.reconnectCount < clients.length) {
    const disconnectCount = opts.reconnectCount;
    const droppedMeta = clients.slice(0, disconnectCount).map((c) => {
      const savedSeq = c.lastSeq;
      c.ws.close(1000, 'Simulated drop');
      return { savedSeq };
    });
    const healthyClients = clients.slice(disconnectCount);
    const healthyStartSeq = Math.max(...healthyClients.map((c) => c.lastSeq));
    const resumeTargetSeq = healthyStartSeq + opts.reconnectWaitBalls;

    // Wait for >= reconnectWaitBalls live deliveries while subset is disconnected.
    const dropWait = Date.now();
    while (Date.now() - dropWait < opts.timeoutMs) {
      if (healthyClients.every((c) => c.lastSeq >= resumeTargetSeq)) break;
      await delay(100);
    }

    // Reconnect dropped clients using each client's exact last received seq.
    const reconnected = await Promise.all(
      droppedMeta.map(({ savedSeq }) =>
        connectClient(toWsUrl(opts.url, opts.matchId, savedSeq)).then((c) => ({ c, savedSeq }))
      )
    );

    // Wait for one more live ball past resumeTargetSeq to verify replay -> live transition.
    const catchupGoalSeq = resumeTargetSeq + 1;
    const catchWait = Date.now();
    while (Date.now() - catchWait < opts.timeoutMs) {
      if (reconnected.every(({ c }) => c.seqs.has(catchupGoalSeq))) break;
      await delay(100);
    }

    let reconnectMissing = 0;
    let reconnectDuplicates = 0;
    let reconnectOutOfOrder = 0;
    for (const { c, savedSeq } of reconnected) {
      reconnectDuplicates += c.duplicates;
      for (let s = savedSeq + 1; s <= catchupGoalSeq; s++) {
        if (!c.seqs.has(s)) reconnectMissing += 1;
      }
      for (let i = 1; i < c.received.length; i++) {
        if (c.received[i].seq <= c.received[i - 1].seq) reconnectOutOfOrder += 1;
      }
      c.ws.close(1000, 'Done');
    }

    summary.reconnectCheck = {
      reconnectedClients: reconnected.length,
      healthyClientsRemainedLive: healthyClients.every((c) => c.seqs.has(catchupGoalSeq)),
      catchupGoalSeq,
      missing: reconnectMissing,
      duplicates: reconnectDuplicates,
      outOfOrder: reconnectOutOfOrder,
    };
  }

  for (const c of clients) {
    if (c.ws.readyState === WebSocket.OPEN || c.ws.readyState === WebSocket.CONNECTING) {
      c.ws.close(1000, 'Load test complete');
    }
  }

  console.log(JSON.stringify(summary, null, 2));

  const failed =
    summary.liveFanout.totalMissing > 0 ||
    summary.liveFanout.totalDuplicates > 0 ||
    summary.liveFanout.outOfOrder > 0 ||
    summary.liveFanout.over1000msCount > 0 ||
    (summary.reconnectCheck &&
      (summary.reconnectCheck.missing > 0 ||
        summary.reconnectCheck.duplicates > 0 ||
        summary.reconnectCheck.outOfOrder > 0 ||
        !summary.reconnectCheck.healthyClientsRemainedLive));

  if (failed) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('[ws-load-test]', err instanceof Error ? err.message : err);
  process.exit(1);
});
