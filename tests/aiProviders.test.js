import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createOllamaService } from '../server/src/services/ollama.service.js';
import { createHybridAiProviders } from '../server/src/services/aiProvider.js';
import { createApp } from '../server/src/app.js';
import { Match } from '../server/src/models/Match.js';
import { Ball } from '../server/src/models/Ball.js';
import { ensureDemoMatch, simulateNextDelivery } from '../server/src/services/simulation.service.js';
import { CommentaryWorker } from '../server/src/services/commentary.worker.js';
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
  JWT_SECRET: 'phase92-hybrid-ai-test-jwt-secret-key-at-least-32-chars',
  CLIENT_ORIGIN: 'http://localhost:5173',
  COMMENTARY_PROVIDER: 'ollama',
  MODERATION_PROVIDER: 'gemini',
  ASK_PROVIDER: 'gemini',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  OLLAMA_MODEL: 'qwen2.5:0.5b',
};

let replSet;

beforeAll(async () => {
  const systemBinary = findLocalMongodBinary();
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: systemBinary ? { systemBinary } : undefined,
  });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Match.syncIndexes(), Ball.syncIndexes()]);
}, 45000);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await ensureDemoMatch();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

describe('Phase 9.2 Hybrid AI Provider Adapter & Ollama Service (MOCKED — zero downloads)', () => {
  it('sends native Ollama /api/chat structured schema payload and records token/throughput metrics', async () => {
    const captured = [];
    const mockFetch = async (url, init) => {
      captured.push({ url, body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: { content: JSON.stringify({ items: [{ seq: 1, commentary: 'R. Sharma scores 4 runs off M. Starc.' }] }) },
          prompt_eval_count: 140,
          eval_count: 25,
          eval_duration: 1_000_000_000, // 1 second -> 25 tok/s
        }),
      };
    };

    const ollama = createOllamaService({
      baseUrl: 'http://127.0.0.1:11434/',
      model: 'qwen2.5:0.5b',
      numCtx: 2048,
      timeoutMs: 10000,
      maxRetries: 0,
      fetchImpl: mockFetch,
    });

    const schema = {
      type: 'object',
      properties: { items: { type: 'array' } },
      required: ['items'],
    };

    const result = await ollama.generateStructuredJson({
      systemInstruction: 'Return JSON.',
      prompt: 'Generate commentary.',
      temperature: 0.2,
      maxOutputTokens: 512,
      responseSchema: schema,
    });

    expect(result.items).toHaveLength(1);
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe('http://127.0.0.1:11434/api/chat');
    expect(captured[0].body).toMatchObject({
      model: 'qwen2.5:0.5b',
      stream: false,
      format: schema,
      options: { temperature: 0.2, num_predict: 512, num_ctx: 2048 },
    });

    const usage = ollama.getUsage();
    expect(usage).toMatchObject({
      requests: 1,
      succeeded: 1,
      failed: 0,
      promptTokens: 140,
      outputTokens: 25,
      totalTokens: 165,
      tokensPerSec: 25,
    });
  });

  it('handles unreachable Ollama, malformed JSON, timeouts, and HTTP 429 cleanly without retry storms', async () => {
    // 1. ECONNREFUSED -> AI_UNAVAILABLE (503)
    const downOllama = createOllamaService({
      maxRetries: 0,
      fetchImpl: async () => {
        throw new Error('fetch failed: ECONNREFUSED');
      },
    });
    await expect(downOllama.generateStructuredJson({ prompt: 'hi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_UNAVAILABLE',
    });

    // 2. Malformed JSON -> AI_INVALID_RESPONSE (503)
    const badJsonOllama = createOllamaService({
      maxRetries: 0,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ message: { content: '{not-valid-json' } }),
      }),
    });
    await expect(badJsonOllama.generateStructuredJson({ prompt: 'hi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_INVALID_RESPONSE',
    });

    // 3. Timeout -> AI_TIMEOUT (503)
    const slowOllama = createOllamaService({
      timeoutMs: 30,
      maxRetries: 0,
      fetchImpl: async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });
    await expect(slowOllama.generateStructuredJson({ prompt: 'hi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_TIMEOUT',
    });

    // 4. HTTP 429 -> RATE_LIMITED (503), zero immediate retry
    let calls429 = 0;
    const rateLimitedOllama = createOllamaService({
      maxRetries: 2,
      fetchImpl: async () => {
        calls429 += 1;
        return {
          ok: false,
          status: 429,
          text: async () => 'Too Many Requests',
        };
      },
    });
    await expect(rateLimitedOllama.generateStructuredJson({ prompt: 'hi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'RATE_LIMITED',
    });
    expect(calls429).toBe(1);
  });

  it('routes commentary=ollama, moderation=gemini, and ask=gemini independently', async () => {
    const geminiCalls = [];
    const ollamaCalls = [];

    const mockGemini = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateStructuredJson: async (opts) => {
        geminiCalls.push(opts);
        return { intent: 'current_score' };
      },
    };

    const mockOllama = {
      provider: 'ollama',
      model: 'qwen2.5:0.5b',
      isConfigured: () => true,
      generateStructuredJson: async (opts) => {
        ollamaCalls.push(opts);
        return { items: [] };
      },
    };

    const providers = createHybridAiProviders({
      env: TEST_ENV,
      geminiService: mockGemini,
      ollamaService: mockOllama,
    });

    expect(providers.names).toStrictEqual({
      commentary: 'ollama',
      moderation: 'gemini',
      ask: 'gemini',
    });
    expect(providers.commentary.provider).toBe('ollama');
    expect(providers.moderation.provider).toBe('gemini');
    expect(providers.ask.provider).toBe('gemini');

    await simulateNextDelivery('demo', { outcome: 'four' });
    const app = createApp({ env: TEST_ENV, aiProviders: providers });

    const askRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current score?' });
    expect(askRes.status).toBe(200);
    expect(Object.keys(askRes.body)).toStrictEqual(['answer']);
    expect(geminiCalls).toHaveLength(1);
    expect(ollamaCalls).toHaveLength(0);
  });

  it('batches 5 balls to Ollama, validates facts, rejects hallucinations, tags ollama:<model>, and never fakes AI when down', async () => {
    let callCount = 0;
    const mockFetch = async (_url, init) => {
      callCount += 1;
      const body = JSON.parse(init.body);
      const userContent = body.messages.find((m) => m.role === 'user')?.content || '';
      const facts = JSON.parse(userContent.split('\n').slice(1).join('\n'));

      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            content: JSON.stringify({
              items: facts.map((f) => {
                // Intentionally hallucinate on seq 3 during first attempt to prove fact validation works for Ollama!
                if (callCount === 1 && f.seq === 3) {
                  return {
                    seq: f.seq,
                    commentary: 'Cracking cover drive for six as the crowd roars!',
                  };
                }
                return {
                  seq: f.seq,
                  commentary:
                    f.extraType === 'wide'
                      ? `${f.bowler} bowls a wide for ${f.runs} extra run.`
                      : `${f.batter} adds ${f.runs} runs off ${f.bowler}.`,
                };
              }),
            }),
          },
          prompt_eval_count: 250,
          eval_count: 95,
          eval_duration: 1_500_000_000,
        }),
      };
    };

    const ollama = createOllamaService({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5:0.5b',
      maxRetries: 0,
      fetchImpl: mockFetch,
    });

    const worker = new CommentaryWorker({
      matchId: 'demo',
      aiService: ollama,
      mode: 'full',
      eventBus: matchEventBus,
      batchSize: 5,
      waitMs: 800,
      baseRetryMs: 150,
      maxAttempts: 4,
    });

    worker.start();
    try {
      await simulateNextDelivery('demo', { outcome: 'dot' });
      await simulateNextDelivery('demo', { outcome: 'single' });
      await simulateNextDelivery('demo', { outcome: 'four' });
      await simulateNextDelivery('demo', { outcome: 'wide' });
      await simulateNextDelivery('demo', { outcome: 'double' });

      // Wait for batch 1 (5 balls) + retry wakeup for rejected seq 3
      await delay(1400);

      expect(callCount).toBe(2);
      const balls = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
      expect(balls).toHaveLength(5);
      for (const b of balls) {
        expect(b.commentary.status).toBe('completed');
        expect(b.commentary.model).toBe('ollama:qwen2.5:0.5b');
      }
      expect(balls[2].commentary.attempts).toBe(2); // seq 3 rejected once, succeeded on retry!

      const stats = await worker.getBacklogStats();
      expect(stats.workerStats.rejectedValidation).toBe(1);
    } finally {
      await worker.stop();
    }

    // Prove unreachable Ollama NEVER writes hardcoded fake commentary as AI-generated
    const offlineOllama = createOllamaService({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5:0.5b',
      maxRetries: 0,
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    await simulateNextDelivery('demo', { outcome: 'six' });
    const offlineWorker = new CommentaryWorker({
      matchId: 'demo',
      aiService: offlineOllama,
      eventBus: matchEventBus,
      batchSize: 5,
      baseRetryMs: 5000,
    });
    const res = await offlineWorker.runOnce();
    expect(res).toMatchObject({ processed: 0, failed: 1 });
    const seq6 = await Ball.findOne({ matchId: 'demo', seq: 6 }).lean();
    expect(seq6.commentary.status).toBe('failed');
    expect(seq6.commentary.text).toBeNull();
  });

  it('uses constrained mode by default for Ollama: rejects digits/event words/tone contradictions and renders verified DB facts', async () => {
    let callCount = 0;
    const mockFetch = async (_url, init) => {
      callCount += 1;
      const body = JSON.parse(init.body);
      const userContent = body.messages.find((m) => m.role === 'user')?.content || '';
      const payload = JSON.parse(userContent.split('\n').slice(1).join('\n'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            content: JSON.stringify({
              items: payload.map((item) => {
                if (callCount === 1 && item.seq === 1) {
                  // Contains digit + event word -> must be rejected!
                  return { seq: item.seq, lead: 'Big 6 boundary hit' };
                }
                if (callCount === 1 && item.seq === 2) {
                  // Tone contradicts dot ball -> must be rejected!
                  return { seq: item.seq, lead: 'Massive crushing blow' };
                }
                return { seq: item.seq, lead: 'Steady pressure builds here' };
              }),
            }),
          },
          prompt_eval_count: 110,
          eval_count: 45,
          eval_duration: 1_000_000_000,
        }),
      };
    };

    const ollama = createOllamaService({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5:0.5b',
      maxRetries: 0,
      fetchImpl: mockFetch,
    });

    const worker = new CommentaryWorker({
      matchId: 'demo',
      aiService: ollama, // mode defaults to 'auto' -> 'constrained'
      eventBus: matchEventBus,
      batchSize: 5,
      waitMs: 800,
      baseRetryMs: 120,
    });

    expect(worker.mode).toBe('constrained');
    worker.start();
    try {
      await simulateNextDelivery('demo', { outcome: 'four' });
      await simulateNextDelivery('demo', { outcome: 'dot' });
      await simulateNextDelivery('demo', { outcome: 'wide' });
      await simulateNextDelivery('demo', { outcome: 'single' });
      await simulateNextDelivery('demo', { outcome: 'wicket', dismissalType: 'bowled' });

      await delay(1400);

      expect(callCount).toBe(2);
      const balls = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
      expect(balls).toHaveLength(5);
      for (const b of balls) {
        expect(b.commentary.status).toBe('completed');
        expect(b.commentary.source).toBe('ai_constrained');
        expect(b.commentary.model).toBe('ollama:qwen2.5:0.5b#constrained');
      }
      expect(balls[0].commentary.text).toContain('hits 4 runs');
      expect(balls[0].commentary.text).toContain('(4/0, 0.1)');
      expect(balls[1].commentary.text).toContain('plays a dot ball');
      expect(balls[2].commentary.text).toContain('wide by');
      expect(balls[3].commentary.text).toContain('takes 1 run');
      expect(balls[4].commentary.text).toContain('WICKET (bowled)');
    } finally {
      await worker.stop();
    }
  });
});
