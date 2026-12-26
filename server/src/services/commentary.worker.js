import { z } from 'zod';
import { Ball } from '../models/Ball.js';
import {
  validateCommentaryLine,
  classifyDeliveryKey,
  validateConstrainedLead,
  composeConstrainedCommentary,
} from '../utils/commentaryValidator.js';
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

const constrainedBatchOutputSchema = z.object({
  items: z.array(
    z.object({
      seq: z.number().int().positive(),
      lead: z.string(),
    })
  ),
});

const CONSTRAINED_SYSTEM_INSTRUCTION = [
  'For each cricket ball event, write a fresh 3-6 word reaction phrase (field: lead).',
  'Rules: plain English words only, NO numbers, NO player names, NO shot/field/weather/crowd words,',
  'and NO outcome nouns (do not say dot, single, double, triple, four, six, boundary, wide, no-ball, wicket, or out).',
  'Match tone to event: calm/pressure for dot, steady/busy for single/double/triple, energetic/crisp for four/six,',
  'disciplined/costly for wide/noball, dramatic/crucial for wicket.',
  'Return JSON only: { "items": [ { "seq": number, "lead": string } ] }.',
].join('\n');

const COMMENTARY_SYSTEM_INSTRUCTION = [
  'Write exactly one short factual cricket commentary line (8-16 words) per input ball.',
  'State only the exact batter, bowler, event, runs, and scoreAfter given for that seq.',
  'Do not add shot types, field positions, weather, crowd noise, or unmentioned events.',
  'Return JSON only: { "items": [ { "seq": number, "commentary": string } ] }.',
].join('\n');

function describeDeliveryEvent(doc) {
  if (doc.wicket?.isWicket) return `wicket (${doc.wicket.type || 'out'}, ${doc.wicket.batterOut || doc.batter} out)`;
  if (doc.extraType === 'wide') return `wide (+${doc.extras} extra)`;
  if (doc.extraType === 'noball') return `no-ball (+${doc.extras} extra)`;
  if (doc.runsOffBat === 0) return 'dot ball (0 runs)';
  if (doc.runsOffBat === 1) return 'single (1 run)';
  if (doc.runsOffBat === 2) return 'double (2 runs)';
  if (doc.runsOffBat === 3) return 'triple (3 runs)';
  if (doc.runsOffBat === 4) return 'four (4 runs)';
  if (doc.runsOffBat === 6) return 'six (6 runs)';
  return `${doc.totalRuns} runs`;
}

function buildBallFacts(doc) {
  const facts = {
    seq: doc.seq,
    ball: `${doc.over}.${doc.delivery}`,
    batter: doc.batter,
    bowler: doc.bowler,
    event: describeDeliveryEvent(doc),
    runs: doc.totalRuns,
    scoreAfter: `${doc.scoreAfter.runs}/${doc.scoreAfter.wickets} (${doc.scoreAfter.overs})`,
  };
  if (doc.extraType) facts.extraType = doc.extraType;
  if (doc.wicket?.isWicket) facts.out = doc.wicket.batterOut || doc.batter;
  return facts;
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
    aiService,
    geminiService,
    mode = 'auto',
    eventBus = matchEventBus,
    coordinator = defaultAiCoordinator,
    batchSize = 5,
    waitMs = 13000,
    maxAttempts = 4,
    baseRetryMs = 2000,
    rateLimitBackoffMs = 30000,
  } = {}) {
    this.matchId = matchId;
    this.aiService = aiService || geminiService;
    this.geminiService = this.aiService; // Backwards-compatible alias for existing callers/tests.
    this.mode =
      mode === 'full' || mode === 'constrained'
        ? mode
        : this.aiService?.provider === 'ollama'
          ? 'constrained'
          : 'full';
    this.eventBus = eventBus;
    this.coordinator = coordinator;
    this.batchSize = batchSize;
    this.waitMs = waitMs;
    this.maxAttempts = maxAttempts;
    this.baseRetryMs = baseRetryMs;
    this.rateLimitBackoffMs = rateLimitBackoffMs;

    this.running = false;
    this.timer = null;
    this.timerDueAt = null;
    this.inFlight = null;
    this.onBallListener = null;
    this.pendingSinceMs = null;
    this.pendingCountHint = 0;
    this.cooldownUntilMs = 0;

    this.stats = {
      completed: 0,
      rejectedValidation: 0,
      batchFailures: 0,
      retriesScheduled: 0,
      batchesRun: 0,
      totalBallsClaimed: 0,
      batchSizeDistribution: {},
      errorCounts: {},
      lastError: null,
    };
  }

  _recordError(code, detail) {
    const key = String(code || 'unknown_error').slice(0, 64);
    this.stats.errorCounts[key] = (this.stats.errorCounts[key] || 0) + 1;
    const summary = detail ? `${key}: ${String(detail).slice(0, 90)}` : key;
    this.stats.lastError = summary;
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
      const now = Date.now();
      if (this.pendingSinceMs === null) {
        this.pendingSinceMs = now;
      }
      this.pendingCountHint += 1;

      if (this.pendingCountHint >= this.batchSize) {
        // Full batch accumulated — flush promptly without waiting out the remaining window.
        this._armTimer(50, { allowShorterReschedule: true });
      } else {
        // Start (but do NOT reset) the accumulation window so ball #1 never waits longer than waitMs.
        const remainingMs = Math.max(50, this.waitMs - (now - this.pendingSinceMs));
        this._armTimer(remainingMs, { allowShorterReschedule: false });
      }
    };
    this.eventBus.on(`ball:${this.matchId}`, this.onBallListener);

    this.recoverStaleProcessing()
      .catch((err) => {
        console.error('[commentary] Recovery error:', err?.message || err);
      })
      .finally(() => {
        if (this.running) {
          this._reconcileSchedule().catch((err) => {
            console.error('[commentary] Schedule reconciliation error:', err?.message || err);
          });
        }
      });
  }

  _armTimer(delayMs, { allowShorterReschedule = false } = {}) {
    if (!this.running || this.inFlight) return;
    const now = Date.now();
    const minCooldownDelay = this.cooldownUntilMs > now ? this.cooldownUntilMs - now : 0;
    const safeDelay = Math.max(10, Math.round(delayMs), minCooldownDelay);
    const desiredDueAt = now + safeDelay;

    if (this.timer) {
      if (!allowShorterReschedule || (this.timerDueAt !== null && this.timerDueAt <= desiredDueAt)) {
        return;
      }
      clearTimeout(this.timer);
      this.timer = null;
      this.timerDueAt = null;
    }

    this.timerDueAt = desiredDueAt;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerDueAt = null;
      this.runOnce()
        .catch((err) => {
          console.error('[commentary] Batch run error:', err?.message || err);
        })
        .finally(() => {
          if (this.running) {
            this._reconcileSchedule().catch((err) => {
              console.error('[commentary] Schedule reconciliation error:', err?.message || err);
            });
          }
        });
    }, safeDelay);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  async _reconcileSchedule() {
    if (!this.running || this.inFlight) return;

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

    const eligibleCount = await Ball.countDocuments(eligibleFilter);
    this.pendingCountHint = eligibleCount;

    if (eligibleCount >= this.batchSize) {
      this.pendingSinceMs = Date.now() - this.waitMs;
      this._armTimer(100, { allowShorterReschedule: true });
      return;
    }

    if (eligibleCount > 0) {
      const oldest = await Ball.findOne(eligibleFilter)
        .sort({ seq: 1 })
        .select({ timestamp: 1, 'commentary.nextRetryAt': 1 })
        .lean();

      const anchorMs = oldest?.commentary?.nextRetryAt
        ? new Date(oldest.commentary.nextRetryAt).getTime()
        : oldest?.timestamp
          ? new Date(oldest.timestamp).getTime()
          : now.getTime();

      this.pendingSinceMs = Math.min(anchorMs, now.getTime());
      const elapsedMs = now.getTime() - this.pendingSinceMs;
      const remainingMs = Math.max(50, Math.min(this.waitMs, this.waitMs - elapsedMs));
      this._armTimer(remainingMs, { allowShorterReschedule: true });
      return;
    }

    // No immediately eligible balls. Reset accumulation anchor and check if any failed ball has a future retry.
    this.pendingSinceMs = null;
    const nextDeferred = await Ball.findOne({
      matchId: this.matchId,
      'commentary.status': 'failed',
      'commentary.attempts': { $lt: this.maxAttempts },
      'commentary.nextRetryAt': { $gt: now },
    })
      .sort({ 'commentary.nextRetryAt': 1 })
      .select({ 'commentary.nextRetryAt': 1 })
      .lean();

    if (nextDeferred?.commentary?.nextRetryAt) {
      const waitRetryMs = Math.max(
        100,
        new Date(nextDeferred.commentary.nextRetryAt).getTime() - now.getTime()
      );
      this._armTimer(waitRetryMs, { allowShorterReschedule: true });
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

    // Deduplicate by seq cleanly.
    const uniqueBySeq = new Map();
    for (const doc of [...newest, ...oldest]) {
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

  async _markRetryable(doc, reason, { isRateLimit = false } = {}) {
    const attempts = doc.commentary?.attempts ?? 1;
    const base = isRateLimit ? Math.max(this.baseRetryMs, this.rateLimitBackoffMs) : this.baseRetryMs;
    const delayMs = Math.min(300000, base * Math.pow(2, Math.max(0, attempts - 1)));
    const nextRetryAt = attempts < this.maxAttempts ? new Date(Date.now() + delayMs) : null;
    if (isRateLimit) {
      this.cooldownUntilMs = Math.max(this.cooldownUntilMs, Date.now() + delayMs);
    }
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
      this.stats.totalBallsClaimed += batch.length;
      const sizeKey = String(batch.length);
      this.stats.batchSizeDistribution[sizeKey] =
        (this.stats.batchSizeDistribution[sizeKey] || 0) + 1;
      this.pendingCountHint = Math.max(0, this.pendingCountHint - batch.length);

      const requestedSeqs = new Set(batch.map((b) => b.seq));
      const ballBySeq = new Map(batch.map((b) => [b.seq, b]));

      const isConstrained = this.mode === 'constrained';
      let rawResult;
      try {
        const payload = isConstrained
          ? batch.map((doc) => ({ seq: doc.seq, event: classifyDeliveryKey(doc) }))
          : batch.map(buildBallFacts);

        const prompt = isConstrained
          ? 'Write one short reaction phrase (lead) for each seq:\n' + JSON.stringify(payload)
          : 'Generate one short factual commentary line for each ball below:\n' + JSON.stringify(payload);

        const responseSchema = isConstrained
          ? {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      seq: { type: 'integer' },
                      lead: { type: 'string' },
                    },
                    required: ['seq', 'lead'],
                  },
                },
              },
              required: ['items'],
            }
          : {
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
            };

        rawResult = await this.coordinator.schedule(
          () =>
            this.geminiService.generateStructuredJson({
              systemInstruction: isConstrained
                ? CONSTRAINED_SYSTEM_INSTRUCTION
                : COMMENTARY_SYSTEM_INSTRUCTION,
              prompt,
              temperature: isConstrained ? 0.35 : 0.2,
              maxOutputTokens: isConstrained
                ? Math.min(320, Math.max(96, batch.length * 36))
                : this.aiService?.provider === 'ollama'
                  ? Math.min(512, Math.max(120, batch.length * 48))
                  : Math.min(2048, Math.max(512, batch.length * 160)),
              responseSchema,
            }),
          { priority: 'low' }
        );
      } catch (err) {
        this.stats.batchFailures += 1;
        const errCode = err?.code || 'ai_error';
        const isRateLimit = errCode === 'RATE_LIMITED' || err?.status === 429;
        const errDetail = err?.details?.[0]?.message || err?.message || 'ai_error';
        this._recordError(errCode, errDetail);
        for (const doc of batch) {
          await this._markRetryable(doc, errCode, { isRateLimit });
        }
        return { processed: 0, failed: batch.length };
      }

      const parsed = (isConstrained ? constrainedBatchOutputSchema : batchOutputSchema).safeParse(rawResult);
      if (!parsed.success) {
        this.stats.batchFailures += 1;
        this._recordError('invalid_batch_schema', parsed.error.issues[0]?.message);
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
        validItemBySeq.set(item.seq, isConstrained ? item.lead : item.commentary);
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

        const candidateRaw = validItemBySeq.get(doc.seq);
        const sourceBall = ballBySeq.get(doc.seq);
        let finalText;

        if (isConstrained) {
          const leadCheck = validateConstrainedLead(sourceBall, candidateRaw);
          if (!leadCheck.valid) {
            this.stats.rejectedValidation += 1;
            this._recordError('validation_rejected', leadCheck.reason);
            await this._markRetryable(doc, leadCheck.reason);
            retryCount += 1;
            continue;
          }
          finalText = composeConstrainedCommentary(sourceBall, leadCheck.lead);
        } else {
          const validation = validateCommentaryLine(sourceBall, candidateRaw);
          if (!validation.valid) {
            this.stats.rejectedValidation += 1;
            this._recordError('validation_rejected', validation.reason);
            await this._markRetryable(doc, validation.reason);
            retryCount += 1;
            continue;
          }
          finalText = validation.text;
        }

        const generatedAt = new Date();
        const rawModel = this.aiService.model || 'gemini-3.5-flash-lite';
        const modelName =
          this.aiService.provider === 'ollama'
            ? `ollama:${rawModel}${isConstrained ? '#constrained' : ''}`
            : `${rawModel}${isConstrained ? '#constrained' : ''}`;
        const commentarySource = isConstrained ? 'ai_constrained' : 'ai_generated';
        const updateRes = await Ball.updateOne(
          { _id: doc._id, 'commentary.status': 'processing' },
          {
            $set: {
              'commentary.status': 'completed',
              'commentary.text': finalText,
              'commentary.model': modelName,
              'commentary.source': commentarySource,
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
            commentary: finalText,
            model: modelName,
            source: commentarySource,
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
    const avgBallsPerBatch =
      this.stats.batchesRun > 0
        ? Number((this.stats.totalBallsClaimed / this.stats.batchesRun).toFixed(2))
        : 0;
    return {
      pending,
      processing,
      failed,
      completed,
      workerStats: {
        ...this.stats,
        batchSizeDistribution: { ...this.stats.batchSizeDistribution },
        errorCounts: { ...this.stats.errorCounts },
        avgBallsPerBatch,
      },
    };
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
      this.timerDueAt = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
  }
}
