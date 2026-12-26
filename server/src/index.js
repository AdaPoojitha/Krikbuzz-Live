import http from 'node:http';
import { loadEnv, assertServerRuntimeConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { createApp } from './app.js';

async function startServer() {
  const env = loadEnv();
  assertServerRuntimeConfig(env);

  await connectDatabase(env.MONGODB_URI);

  const app = createApp({ env });
  const server = http.createServer(app);

  // Phase 3 attachment point:
  // Native WebSocket hub (`ws`) will attach to `server` handling upgrade requests at `/ws`.

  server.listen(env.PORT, () => {
    console.log(
      `[krikbuzz-server] Listening on http://localhost:${env.PORT} (env=${env.NODE_ENV})`
    );
  });

  const shutdown = (signal) => {
    console.log(`[krikbuzz-server] Received ${signal}, shutting down gracefully...`);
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
