import http from 'node:http';
import { loadEnv, assertServerRuntimeConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { createApp } from './app.js';
import { ensureDemoMatch } from './services/simulation.service.js';
import {
  attachPredictionLifecycleListeners,
  recoverPendingPredictions,
} from './services/prediction.service.js';
import { createGeminiService } from './services/gemini.service.js';
import { CommentaryWorker } from './services/commentary.worker.js';
import { defaultAiCoordinator } from './services/aiCoordinator.js';
import { MatchSimulator } from './simulator/matchSimulator.js';
import { createWsHub } from './websocket/wsHub.js';
import { matchEventBus } from './events/matchEvents.js';
import { DEMO_MATCH_ID } from './utils/scoringEngine.js';

async function startServer() {
  const env = loadEnv();
  assertServerRuntimeConfig(env);

  await connectDatabase(env.MONGODB_URI);

  // Ensure the always-live demo match exists and recover its last committed state.
  const demoMatch = await ensureDemoMatch();
  console.log(
    `[krikbuzz-server] Demo match ready (id=${demoMatch.matchId}, cycle=${demoMatch.cycleId}, lastSeq=${demoMatch.lastSeq})`
  );

  // Shared server-side Gemini service (never exposed to frontend).
  const geminiService = createGeminiService({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
    timeoutMs: env.GEMINI_TIMEOUT_MS,
    maxRetries: env.GEMINI_MAX_RETRIES,
  });

  // Attach non-blocking prediction settlement & void listeners, then recover any unsettled overs.
  const detachPredictionListeners = attachPredictionLifecycleListeners(matchEventBus);
  const recovery = await recoverPendingPredictions(DEMO_MATCH_ID, { eventBus: matchEventBus });
  if (recovery.settledTotal > 0 || recovery.voidedTotal > 0) {
    console.log(
      `[predictions] Startup recovery settled=${recovery.settledTotal}, voided=${recovery.voidedTotal}`
    );
  }

  const app = createApp({ env, geminiService });
  const server = http.createServer(app);

  // Native WebSocket hub attached to the exact same HTTP server and port at /ws.
  const wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws' });

  // Non-blocking background AI commentary worker (independent of ball broadcast).
  let commentaryWorker = null;
  if (env.COMMENTARY_ENABLED && geminiService.isConfigured()) {
    commentaryWorker = new CommentaryWorker({
      matchId: DEMO_MATCH_ID,
      geminiService,
      eventBus: matchEventBus,
      coordinator: defaultAiCoordinator,
      batchSize: env.COMMENTARY_BATCH_SIZE,
      waitMs: env.COMMENTARY_BATCH_WAIT_MS,
      maxAttempts: env.COMMENTARY_MAX_ATTEMPTS,
    });
    commentaryWorker.start();
    console.log(
      `[commentary] Worker started (model=${env.GEMINI_MODEL}, batchSize=${env.COMMENTARY_BATCH_SIZE}, waitMs=${env.COMMENTARY_BATCH_WAIT_MS})`
    );
  } else {
    console.log(
      `[commentary] Worker disabled (enabled=${env.COMMENTARY_ENABLED}, configured=${geminiService.isConfigured()})`
    );
  }

  let simulator = null;
  if (env.SIMULATOR_ENABLED) {
    simulator = new MatchSimulator({
      matchId: DEMO_MATCH_ID,
      intervalMs: env.SIMULATOR_INTERVAL_MS,
    });
    simulator.start();
  } else {
    console.log('[simulator] Disabled via SIMULATOR_ENABLED=false');
  }

  server.listen(env.PORT, () => {
    console.log(
      `[krikbuzz-server] Listening on http://localhost:${env.PORT} (env=${env.NODE_ENV}, ws=/ws)`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[krikbuzz-server] Received ${signal}, shutting down gracefully...`);

    try {
      if (simulator) {
        await simulator.stop();
      }
    } catch (simErr) {
      console.error('[krikbuzz-server] Error stopping simulator:', simErr?.message || simErr);
    }

    try {
      if (commentaryWorker) {
        await commentaryWorker.stop();
      }
    } catch (commErr) {
      console.error('[krikbuzz-server] Error stopping commentary worker:', commErr?.message || commErr);
    }

    try {
      detachPredictionListeners();
      await wsHub.close();
    } catch (wsErr) {
      console.error('[krikbuzz-server] Error closing WebSocket hub:', wsErr?.message || wsErr);
    }

    server.close(async (err) => {
      try {
        await disconnectDatabase();
      } catch (dbErr) {
        console.error('[krikbuzz-server] Error disconnecting database:', dbErr?.message || dbErr);
      }
      if (err) {
        console.error('[krikbuzz-server] Error during shutdown:', err.message);
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
