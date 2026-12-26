import { WebSocket, WebSocketServer } from 'ws';
import { Match } from '../models/Match.js';
import { Ball, serializeBall } from '../models/Ball.js';
import { matchEventBus } from '../events/matchEvents.js';

const DEFAULT_HEARTBEAT_MS = 30000;
const DEFAULT_MAX_BUFFER_MESSAGES = 5000;
const DEFAULT_MAX_BUFFER_BYTES = 4 * 1024 * 1024; // 4 MiB
const DEFAULT_MAX_BUFFERED_AMOUNT = 1024 * 1024; // 1 MiB
const REPLAY_BATCH_SIZE = 100;

function rejectUpgrade(socket, statusCode, statusText) {
  if (socket.destroyed) return;
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      'Connection: close\r\n' +
      'Content-Type: text/plain\r\n' +
      `Content-Length: ${Buffer.byteLength(statusText)}\r\n` +
      '\r\n' +
      statusText
  );
  socket.destroy();
}

function parseOptionalSince(rawSince) {
  if (rawSince === null || rawSince === '') {
    return { provided: false, value: null };
  }
  if (!/^\d+$/.test(rawSince)) {
    return { provided: true, valid: false, value: null };
  }
  const value = Number(rawSince);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { provided: true, valid: false, value: null };
  }
  return { provided: true, valid: true, value };
}

function formatCanonicalBallMessage(ball, { publishedAt } = {}) {
  const base = {
    type: 'ball',
    matchId: ball.matchId,
    seq: Number(ball.seq),
    cycleId: ball.cycleId,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
    over: ball.over,
    delivery: ball.delivery,
    legal: ball.legal,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType ?? null,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    scoreAfter: ball.scoreAfter,
    timestamp: ball.timestamp instanceof Date ? ball.timestamp.toISOString() : ball.timestamp,
  };
  if (publishedAt !== undefined) {
    base.publishedAt = publishedAt;
  }
  return base;
}

/**
 * Attaches a native `ws` WebSocket hub to an existing Node HTTP server at `/ws`.
 *
 * Exact contract:
 *   WS /ws?matchId=<id>&since=<seq>
 *
 * When `since` is omitted, the client starts from the match's current committed `lastSeq`
 * (live-only from connection time forward). Pass `since=0` to replay the full history.
 *
 * Race-free replay algorithm:
 *   1. Register client immediately in `mode = 'replaying'` BEFORE any async DB read.
 *   2. Any committed ball emitted while replay runs is appended to `client.buffer`.
 *   3. Read committed high-water `lastSeq` from Match.
 *   4. Stream stored balls where `sinceSeq < seq <= highWaterSeq` via cursor.
 *   5. Synchronously drain `client.buffer` (no awaits!), deduping by `seq <= lastSentSeq`,
 *      then atomically flip `client.mode = 'live'`.
 */
export function createWsHub({
  server,
  eventBus = matchEventBus,
  path = '/ws',
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  maxBufferMessages = DEFAULT_MAX_BUFFER_MESSAGES,
  maxBufferBytes = DEFAULT_MAX_BUFFER_BYTES,
  maxBufferedAmount = DEFAULT_MAX_BUFFERED_AMOUNT,
  replayQueryFn = null, // optional hook for tests
} = {}) {
  const wss = new WebSocketServer({ noServer: true });
  // Map<matchId, Set<ClientState>>
  const rooms = new Map();
  let closed = false;

  function addClient(client) {
    let set = rooms.get(client.matchId);
    if (!set) {
      set = new Set();
      rooms.set(client.matchId, set);
    }
    set.add(client);
  }

  function removeClient(client) {
    client.closed = true;
    client.buffer = [];
    client.bufferBytes = 0;
    const set = rooms.get(client.matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      rooms.delete(client.matchId);
    }
  }

  function disconnectOverloaded(client, code = 1013, reason = 'Slow consumer; reconnect with last seq') {
    if (client.closed) return;
    removeClient(client);
    try {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.close(code, reason);
      } else {
        client.ws.terminate();
      }
    } catch {
      try {
        client.ws.terminate();
      } catch {
        // ignore close race
      }
    }
  }

  function safeSend(client, payload, seq) {
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (seq <= client.lastSentSeq) {
      return true;
    }
    if (client.ws.bufferedAmount > maxBufferedAmount) {
      disconnectOverloaded(client, 1013, 'Backpressure limit exceeded; reconnect with last seq');
      return false;
    }
    try {
      client.ws.send(payload);
      client.lastSentSeq = seq;
      return true;
    } catch {
      removeClient(client);
      return false;
    }
  }

  function onBallEvent(event) {
    const set = rooms.get(event.matchId);
    if (!set || set.size === 0) return;

    const publishedAt = Date.now();
    const message = formatCanonicalBallMessage(event.ball, { publishedAt });
    // Serialize once for the entire match room.
    const payload = JSON.stringify(message);
    const payloadBytes = Buffer.byteLength(payload, 'utf8');

    for (const client of [...set]) {
      if (client.closed) continue;

      if (client.mode === 'replaying') {
        if (event.seq <= client.lastSentSeq) {
          continue;
        }
        if (
          client.buffer.length + 1 > maxBufferMessages ||
          client.bufferBytes + payloadBytes > maxBufferBytes
        ) {
          disconnectOverloaded(client, 1013, 'Replay buffer exceeded; reconnect with last seq');
          continue;
        }
        client.buffer.push({ seq: event.seq, payload });
        client.bufferBytes += payloadBytes;
      } else {
        safeSend(client, payload, event.seq);
      }
    }
  }

  async function runReplay(client, sinceProvided, sinceValue) {
    try {
      const matchDoc = await Match.findOne({ matchId: client.matchId })
        .select('lastSeq')
        .lean();

      if (client.closed) return;
      if (!matchDoc) {
        client.ws.close(1008, 'Match not found');
        removeClient(client);
        return;
      }

      const highWaterSeq = matchDoc.lastSeq;
      const effectiveSince = sinceProvided ? sinceValue : highWaterSeq;
      client.lastSentSeq = effectiveSince;

      if (sinceProvided && highWaterSeq > effectiveSince) {
        const cursor = replayQueryFn
          ? replayQueryFn(client.matchId, effectiveSince, highWaterSeq)
          : Ball.find({
              matchId: client.matchId,
              seq: { $gt: effectiveSince, $lte: highWaterSeq },
            })
              .sort({ seq: 1 })
              .lean()
              .cursor({ batchSize: REPLAY_BATCH_SIZE });

        for await (const doc of cursor) {
          if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
            return;
          }
          const ball = serializeBall(doc);
          const payload = JSON.stringify(formatCanonicalBallMessage(ball));
          const sent = safeSend(client, payload, ball.seq);
          if (!sent) return;
        }
      }

      if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
        return;
      }

      // Synchronous atomic drain + transition to live mode (no awaits inside!).
      if (client.buffer.length > 0) {
        client.buffer.sort((a, b) => a.seq - b.seq);
        for (const item of client.buffer) {
          if (client.closed) return;
          if (item.seq <= client.lastSentSeq) {
            continue;
          }
          const sent = safeSend(client, item.payload, item.seq);
          if (!sent) return;
        }
        client.buffer = [];
        client.bufferBytes = 0;
      }

      client.mode = 'live';
    } catch (err) {
      if (!client.closed) {
        console.error('[ws] Replay error:', err instanceof Error ? err.message : err);
        disconnectOverloaded(client, 1011, 'Replay failed; please reconnect');
      }
    }
  }

  function onNonBallBroadcast(event) {
    const set = rooms.get(event.matchId);
    if (!set || set.size === 0) return;

    const payload = JSON.stringify(event);
    for (const client of [...set]) {
      if (client.closed || client.mode !== 'live' || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (client.ws.bufferedAmount > maxBufferedAmount) {
        disconnectOverloaded(client, 1013, 'Backpressure limit exceeded; reconnect with last seq');
        continue;
      }
      try {
        client.ws.send(payload);
      } catch {
        removeClient(client);
      }
    }
  }

  function handleUpgrade(req, socket, head) {
    if (closed) {
      return rejectUpgrade(socket, 503, 'Service Unavailable');
    }

    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      return rejectUpgrade(socket, 400, 'Bad Request');
    }

    if (url.pathname !== path) {
      return rejectUpgrade(socket, 404, 'Not Found');
    }

    const matchId = (url.searchParams.get('matchId') || '').trim();
    if (!matchId) {
      return rejectUpgrade(socket, 400, 'Missing matchId query parameter');
    }

    const parsedSince = parseOptionalSince(url.searchParams.get('since'));
    if (parsedSince.provided && !parsedSince.valid) {
      return rejectUpgrade(socket, 400, 'Invalid since query parameter');
    }

    // Verify match exists before completing WebSocket handshake.
    Match.findOne({ matchId })
      .select('_id')
      .lean()
      .then((exists) => {
        if (closed) {
          return rejectUpgrade(socket, 503, 'Service Unavailable');
        }
        if (!exists) {
          return rejectUpgrade(socket, 404, 'Match Not Found');
        }
        if (socket.destroyed) return;

        wss.handleUpgrade(req, socket, head, (ws) => {
          const client = {
            ws,
            matchId,
            isAlive: true,
            mode: 'replaying',
            buffer: [],
            bufferBytes: 0,
            lastSentSeq: parsedSince.provided ? parsedSince.value : -1,
            closed: false,
          };

          // Register immediately BEFORE any async replay query so zero live balls are missed.
          addClient(client);

          ws.on('pong', () => {
            client.isAlive = true;
          });

          ws.on('close', () => {
            removeClient(client);
          });

          ws.on('error', () => {
            removeClient(client);
          });

          // Kick off async replay + atomic drain.
          runReplay(client, parsedSince.provided, parsedSince.value);
        });
      })
      .catch(() => {
        rejectUpgrade(socket, 500, 'Internal Server Error');
      });
  }

  server.on('upgrade', handleUpgrade);
  eventBus.on('ball', onBallEvent);
  eventBus.on('leaderboard', onNonBallBroadcast);
  eventBus.on('prediction_window', onNonBallBroadcast);
  eventBus.on('chat', onNonBallBroadcast);
  eventBus.on('commentary', onNonBallBroadcast);

  const heartbeatTimer = setInterval(() => {
    for (const set of rooms.values()) {
      for (const client of [...set]) {
        if (client.closed) continue;
        if (!client.isAlive) {
          removeClient(client);
          try {
            client.ws.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        client.isAlive = false;
        try {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        } catch {
          removeClient(client);
        }
      }
    }
  }, heartbeatMs);

  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  function getStats() {
    const byMatch = {};
    let totalClients = 0;
    for (const [matchId, set] of rooms.entries()) {
      byMatch[matchId] = set.size;
      totalClients += set.size;
    }
    return { totalClients, byMatch };
  }

  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeatTimer);
    eventBus.off('ball', onBallEvent);
    eventBus.off('leaderboard', onNonBallBroadcast);
    eventBus.off('prediction_window', onNonBallBroadcast);
    eventBus.off('chat', onNonBallBroadcast);
    eventBus.off('commentary', onNonBallBroadcast);
    server.off('upgrade', handleUpgrade);

    for (const set of rooms.values()) {
      for (const client of [...set]) {
        client.closed = true;
        try {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.close(1001, 'Server shutting down');
          } else {
            client.ws.terminate();
          }
        } catch {
          // ignore
        }
      }
    }
    rooms.clear();

    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return { wss, getStats, close };
}
