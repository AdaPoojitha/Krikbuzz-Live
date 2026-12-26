import http from 'node:http';
import { loadEnv, assertServerRuntimeConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { createApp } from './app.js';
import { ensureDemoMatch } from './services/simulation.service.js';
import {
  attachPredictionLifecycleListeners,
  recoverPendingPredictions,
} from './services/prediction.service.js';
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

  const app = createApp({ env });
  const server = http.createServer(app);

  // Attach non-blocking prediction settlement & void listeners, then recover any unsettled overs.
  const detachPredictionListeners = attachPredictionLifecycleListeners(matchEventBus);
  const recovery = await recoverPendingPredictions(DEMO_MATCH_ID, { eventBus: matchEventBus });
  if (recovery.settledTotal > 0 || recovery.voidedTotal > 0) {
    console.log(
      `[predictions] Startup recovery settled=${recovery.settledTotal}, voided=${recovery.voidedTotal}`
    );
  }

  // Native WebSocket hub attached to the exact same HTTP server and port at /ws.
  const wsHub = createWsHub({ server, eventBus: matchEventBus, path: '/ws' });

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
