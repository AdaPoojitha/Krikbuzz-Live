import { z } from 'zod';
import { Ball } from '../models/Ball.js';
import { validateCommentaryLine } from '../utils/commentaryValidator.js';
import { matchEventBus } from '../events/matchEvents.js';
import { defaultAiCoordinator } from './aiCoordinator.js';

const batchOutputSchema = z.object({
  items: z.array(
    z.object({
      seq: z.number().int().positive(),
      commentary: z.string(),
    })
  ),
});

const COMMENTARY_SYSTEM_INSTRUCTION = [
  'You are a concise cricket ball-by-ball commentary writer.',
  'Generate EXACTLY ONE short factual commentary sentence (10-22 words) for each ball in the JSON input.',
  'STRICT GROUNDING RULES:',
  '- Use ONLY the explicit fields provided for THAT specific ball (batter, bowler, runsOffBat, extras, extraType, totalRuns, wicket, over, delivery, scoreAfter).',
  '- NEVER invent shot types (no cover drive, pull, yorker, bouncer), field positions (no mid-wicket, long-on, slip), weather, pitch conditions, or crowd reactions.',
  '- NEVER confuse a four with a six, or claim a wicket when isWicket is false.',
  '- For wide deliveries include the word "wide". For no-ball deliveries include "no-ball".',
  '- NEVER mix facts across different ball seq numbers.',
  '- Return ONLY JSON matching: { "items": [ { "seq": number, "commentary": string } ] }.',
].join('\n');

function buildBallFacts(doc) {
  return {
    seq: doc.seq,
    over: doc.over,
    delivery: doc.delivery,
    batter: doc.batter,
    bowler: doc.bowler,
    runsOffBat: doc.runsOffBat,
    extras: doc.extras,
    extraType: doc.extraType ?? null,
    totalRuns: doc.totalRuns,
    isWicket: Boolean(doc.wicket?.isWicket),
    dismissalType: doc.wicket?.type ?? null,
    batterOut: doc.wicket?.batterOut ?? null,
    scoreAfter: {
      runs: doc.scoreAfter.runs,
      wickets: doc.scoreAfter.wickets,
      overs: doc.scoreAfter.overs,
    },
  };
}

/**
 * Asynchronous batched commentary worker.
 * - Never blocks the scoring transaction or live ball broadcast.
 * - Processes committed balls even when zero fans are connected.
 * - Prevents starvation by combining newest pending balls with oldest retryable/pending balls.
 * - Recovers stale `processing` records on startup.
 */
export class CommentaryWorker {
  constructor({
    matchId = 'demo',
    geminiService,
    eventBus = matchEventBus,
    coordinator = defaultAiCoordinator,
    batchSize = 5,
    waitMs = 1500,
    maxAttempts = 4,
    baseRetryMs = 2000,
  } = {}) {
    this.matchId = matchId;
    this.geminiService = geminiService;
    this.eventBus = eventBus;
    this.coordinator = coordinator;
    this.batchSize = batchSize;
    this.waitMs = waitMs;
    this.maxAttempts = maxAttempts;
    this.baseRetryMs = baseRetryMs;

    this.running = false;
    this.timer = null;
    this.inFlight = null;
    this.onBallListener = null;

    this.stats = {
      completed: 0,
      rejectedValidation: 0,
      batchFailures: 0,
      retriesScheduled: 0,
      batchesRun: 0,
    };
  }

  async recoverStaleProcessing() {
    await Ball.updateMany(
      { matchId: this.matchId, 'commentary.status': 'processing' },
      { $set: { 'commentary.status': 'pending' } }
    );
  }

  start() {
    if (this.running) return;
    this.running = true;

    this.onBallListener = () => {
      this._scheduleSoon(Math.min(this.waitMs, 400));
    };
    this.eventBus.on(`ball:${this.matchId}`, this.onBallListener);

    this.recoverStaleProcessing()
      .catch((err) => {
        console.error('[commentary] Recovery error:', err?.message || err);
      })
      .finally(() => {
        this._scheduleSoon(100);
      });
  }

  _scheduleSoon(delayMs) {
    if (!this.running || this.timer || this.inFlight) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.runOnce().finally(() => {
        if (this.running) {
          this._scheduleSoon(this.waitMs);
        }
      });
    }, Math.max(10, delayMs));
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  async _claimBatch() {
    const now = new Date();
    const eligibleFilter = {
      matchId: this.matchId,
      'commentary.status': { $in: ['pending', 'failed'] },
      'commentary.attempts': { $lt: this.maxAttempts },
      $or: [
        { 'commentary.nextRetryAt': null },
        { 'commentary.nextRetryAt': { $lte: now } },
      ],
    };

    // Prioritize timely recent balls while reserving 1 slot for oldest pending to prevent starvation.
    const newestLimit = this.batchSize > 1 ? this.batchSize - 1 : 1;
    const newest = await Ball.find(eligibleFilter)
      .sort({ seq: -1 })
      .limit(newestLimit)
      .lean();

    const claimedIds = new Set(newest.map((d) => d._id.toString()));
    const remaining = this.batchSize - newest.length;
    let oldest = [];
    if (remaining > 0) {
      oldest = await Ball.find({
        ...eligibleFilter,
        _id: { $nin: newest.map((d) => d._id) },
      })
        .sort({ seq: 1 })
        .limit(remaining)
        .lean();
    }

    const candidates = [...newest, ...oldest].filter((d) => {
      const id = d._id.toString();
      if (claimedIds.has(id)) {
        claimedIds.delete(id);
        return true;
      }
      return true;
    });

    // Deduplicate by seq cleanly.
    const uniqueBySeq = new Map();
    for (const doc of candidates) {
      uniqueBySeq.set(doc.seq, doc);
    }
    const batch = [...uniqueBySeq.values()].sort((a, b) => a.seq - b.seq);
    if (batch.length === 0) return [];

    const batchIds = batch.map((b) => b._id);
    const claimRes = await Ball.updateMany(
      {
        _id: { $in: batchIds },
        'commentary.status': { $in: ['pending', 'failed'] },
      },
      {
        $set: { 'commentary.status': 'processing' },
        $inc: { 'commentary.attempts': 1 },
      }
    );

    if (claimRes.modifiedCount === 0) return [];

    // Re-read only the docs actually claimed by this worker.
    return Ball.find({ _id: { $in: batchIds }, 'commentary.status': 'processing' })
      .sort({ seq: 1 })
      .lean();
  }

  async _markRetryable(doc, reason) {
    const attempts = doc.commentary?.attempts ?? 1;
    const delayMs = this.baseRetryMs * Math.pow(2, Math.max(0, attempts - 1));
    const nextRetryAt = attempts < this.maxAttempts ? new Date(Date.now() + delayMs) : null;
    await Ball.updateOne(
      { _id: doc._id, 'commentary.status': 'processing' },
      {
        $set: {
          'commentary.status': 'failed',
          'commentary.nextRetryAt': nextRetryAt,
          'commentary.lastError': String(reason || 'generation_failed').slice(0, 120),
        },
      }
    );
    this.stats.retriesScheduled += 1;
    this.coordinator?.recordRetry?.();
  }

  async runOnce() {
    if (this.inFlight) return this.inFlight;
    if (!this.geminiService || !this.geminiService.isConfigured()) {
      return { processed: 0, skipped: 'ai_unconfigured' };
    }

    this.inFlight = (async () => {
      const batch = await this._claimBatch();
      if (batch.length === 0) return { processed: 0 };

      this.stats.batchesRun += 1;
      const requestedSeqs = new Set(batch.map((b) => b.seq));
      const ballBySeq = new Map(batch.map((b) => [b.seq, b]));

      let rawResult;
      try {
        const prompt =
          'Generate one short factual commentary line for each ball below:\n' +
          JSON.stringify(batch.map(buildBallFacts));

        rawResult = await this.coordinator.schedule(
          () =>
            this.geminiService.generateStructuredJson({
              systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
              prompt,
              temperature: 0.2,
              maxOutputTokens: Math.min(1024, Math.max(120, batch.length * 80)),
              responseSchema: {
                type: 'object',
                properties: {
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        seq: { type: 'integer' },
                        commentary: { type: 'string' },
                      },
                      required: ['seq', 'commentary'],
                    },
                  },
                },
                required: ['items'],
              },
            }),
          { priority: 'low' }
        );
      } catch (err) {
        this.stats.batchFailures += 1;
        for (const doc of batch) {
          await this._markRetryable(doc, err?.code || err?.message || 'ai_error');
        }
        return { processed: 0, failed: batch.length };
      }

      const parsed = batchOutputSchema.safeParse(rawResult);
      if (!parsed.success) {
        this.stats.batchFailures += 1;
        for (const doc of batch) {
          await this._markRetryable(doc, 'invalid_batch_schema');
        }
        return { processed: 0, failed: batch.length };
      }

      // Check for duplicate or unknown seq outputs inside the batch.
      const seenSeqs = new Set();
      const duplicateSeqs = new Set();
      const validItemBySeq = new Map();

      for (const item of parsed.data.items) {
        if (!requestedSeqs.has(item.seq)) continue; // Ignore unknown seq safely
        if (seenSeqs.has(item.seq)) {
          duplicateSeqs.add(item.seq);
          validItemBySeq.delete(item.seq);
          continue;
        }
        seenSeqs.add(item.seq);
        validItemBySeq.set(item.seq, item.commentary);
      }

      let completedCount = 0;
      let retryCount = 0;

      for (const doc of batch) {
        if (duplicateSeqs.has(doc.seq)) {
          await this._markRetryable(doc, 'duplicate_seq_in_batch');
          retryCount += 1;
          continue;
        }
        if (!validItemBySeq.has(doc.seq)) {
          await this._markRetryable(doc, 'missing_seq_in_batch');
          retryCount += 1;
          continue;
        }

        const candidateText = validItemBySeq.get(doc.seq);
        const validation = validateCommentaryLine(ballBySeq.get(doc.seq), candidateText);
        if (!validation.valid) {
          this.stats.rejectedValidation += 1;
          await this._markRetryable(doc, validation.reason);
          retryCount += 1;
          continue;
        }

        const generatedAt = new Date();
        const modelName = this.geminiService.model || 'gemini-3.5-flash-lite';
        const updateRes = await Ball.updateOne(
          { _id: doc._id, 'commentary.status': 'processing' },
          {
            $set: {
              'commentary.status': 'completed',
              'commentary.text': validation.text,
              'commentary.model': modelName,
              'commentary.generatedAt': generatedAt,
              'commentary.nextRetryAt': null,
              'commentary.lastError': null,
            },
          }
        );

        if (updateRes.modifiedCount === 1) {
          completedCount += 1;
          this.stats.completed += 1;
          this.eventBus.publishCommentary({
            matchId: doc.matchId,
            seq: doc.seq,
            commentary: validation.text,
            model: modelName,
            generatedAt: generatedAt.toISOString(),
          });
        }
      }

      return { processed: completedCount, retried: retryCount };
    })().finally(() => {
      this.inFlight = null;
    });

    return this.inFlight;
  }

  async getBacklogStats() {
    const [pending, processing, failed, completed] = await Promise.all([
      Ball.countDocuments({ matchId: this.matchId, 'commentary.status': 'pending' }),
      Ball.countDocuments({ matchId: this.matchId, 'commentary.status': 'processing' }),
      Ball.countDocuments({ matchId: this.matchId, 'commentary.status': 'failed' }),
      Ball.countDocuments({ matchId: this.matchId, 'commentary.status': 'completed' }),
    ]);
    return { pending, processing, failed, completed, workerStats: { ...this.stats } };
  }

  async stop() {
    this.running = false;
    if (this.onBallListener) {
      this.eventBus.off(`ball:${this.matchId}`, this.onBallListener);
      this.onBallListener = null;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
  }
}
