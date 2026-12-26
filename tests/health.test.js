import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/src/app.js';

describe('GET /api/health', () => {
  const app = createApp({
    env: {
      NODE_ENV: 'test',
      PORT: 5000,
      CLIENT_ORIGIN: 'http://localhost:5173',
    },
  });

  it('returns HTTP 200 with exact JSON body {"status":"ok"}', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toStrictEqual({ status: 'ok' });
    expect(Object.keys(response.body)).toStrictEqual(['status']);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const response = await request(app).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toHaveProperty('error');
  });
});
