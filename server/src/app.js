import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { createApiRouter } from './routes/index.js';
import { notFoundHandler } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_CLIENT_DIST = path.resolve(__dirname, '../..', 'client', 'dist');

/**
 * Creates the Express application without binding a network port.
 * Separating app creation from server startup allows Supertest to test routes cleanly.
 */
export function createApp({
  env,
  clientDistPath = DEFAULT_CLIENT_DIST,
  geminiService,
  ollamaService,
  aiProviders,
  moderationService,
  chatRateLimiter,
  askService,
  askRateLimiter,
} = {}) {
  const app = express();

  app.disable('x-powered-by');

  // Trust first proxy hop in production PaaS deployments (e.g., Render/Railway) for rate limiting.
  const nodeEnv = env?.NODE_ENV ?? process.env.NODE_ENV ?? 'development';
  if (nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  // Baseline security headers without adding extra dependencies.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // In development, allow requests from the Vite dev server origin when not using the proxy.
  // In single-service production, frontend and API share the exact same origin.
  if (nodeEnv === 'development' && env?.CLIENT_ORIGIN) {
    const allowedOrigins = env.CLIENT_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
    app.use(cors({ origin: allowedOrigins }));
  }

  app.use(express.json({ limit: '100kb' }));

  // Mount REST API routes under /api
  app.use(
    '/api',
    createApiRouter({
      env,
      geminiService,
      ollamaService,
      aiProviders,
      moderationService,
      chatRateLimiter,
      askService,
      askRateLimiter,
    })
  );

  // Unknown API routes return JSON 404 rather than HTML.
  app.use('/api', notFoundHandler);

  // Single-service production deployment: serve the built React app from client/dist
  // and fall back to index.html for client-side routes (excluding /api and /ws).
  const indexHtmlPath = path.join(clientDistPath, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistPath));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.use(notFoundHandler);
  }

  app.use(errorHandler);

  return app;
}
