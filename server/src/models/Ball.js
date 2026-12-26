import mongoose from 'mongoose';

const wicketSchema = new mongoose.Schema(
  {
    isWicket: { type: Boolean, default: false },
    type: {
      type: String,
      enum: ['bowled', 'caught', 'lbw', 'run out', null],
      default: null,
    },
    batterOut: { type: String, default: null },
  },
  { _id: false }
);

const scoreAfterSchema = new mongoose.Schema(
  {
    runs: { type: Number, required: true },
    wickets: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
    overs: { type: String, required: true },
    runRate: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    target: { type: Number, default: null },
  },
  { _id: false }
);

const commentarySchema = new mongoose.Schema(
  {
    text: { type: String, default: null },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      default: 'pending',
    },
    model: { type: String, default: null },
    source: {
      type: String,
      enum: ['ai_generated', 'ai_constrained', null],
      default: null,
    },
    generatedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    nextRetryAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { _id: false }
);

// Compact field representation for long-term storage efficiency.
const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    cycleId: { type: String, required: true },
    cycleNumber: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    delivery: { type: Number, required: true, min: 1 },
    legal: { type: Boolean, required: true },
    batter: { type: String, required: true },
    bowler: { type: String, required: true },
    runsOffBat: { type: Number, required: true, min: 0 },
    extras: { type: Number, required: true, min: 0 },
    extraType: { type: String, enum: ['wide', 'noball', null], default: null },
    totalRuns: { type: Number, required: true, min: 0 },
    wicket: { type: wicketSchema, required: true },
    scoreAfter: { type: scoreAfterSchema, required: true },
    commentary: { type: commentarySchema, default: () => ({ status: 'pending', attempts: 0 }) },
    timestamp: { type: Date, default: Date.now, required: true },
  },
  {
    versionKey: false,
    collection: 'balls',
  }
);

// Guarantees strictly ordered, duplicate-free sequence numbers per match.
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

// Supports Phase 5 prediction scoring and per-over queries.
ballSchema.index({ matchId: 1, cycleId: 1, innings: 1, over: 1 });

// Partial index: only tracks unfinished commentary (completed balls add zero index overhead).
ballSchema.index(
  { matchId: 1, 'commentary.status': 1, seq: -1 },
  {
    partialFilterExpression: {
      'commentary.status': { $in: ['pending', 'processing', 'failed'] },
    },
  }
);

export const Ball = mongoose.models.Ball || mongoose.model('Ball', ballSchema);

export function serializeBall(doc) {
  return {
    type: 'ball',
    matchId: doc.matchId,
    seq: doc.seq,
    cycleId: doc.cycleId,
    cycleNumber: doc.cycleNumber,
    innings: doc.innings,
    over: doc.over,
    delivery: doc.delivery,
    legal: doc.legal,
    batter: doc.batter,
    bowler: doc.bowler,
    runsOffBat: doc.runsOffBat,
    extras: doc.extras,
    extraType: doc.extraType ?? null,
    totalRuns: doc.totalRuns,
    wicket: {
      isWicket: Boolean(doc.wicket?.isWicket),
      type: doc.wicket?.type ?? null,
      batterOut: doc.wicket?.batterOut ?? null,
    },
    scoreAfter: {
      runs: doc.scoreAfter.runs,
      wickets: doc.scoreAfter.wickets,
      legalBalls: doc.scoreAfter.legalBalls,
      overs: doc.scoreAfter.overs,
      runRate: doc.scoreAfter.runRate,
      innings: doc.scoreAfter.innings,
      target: doc.scoreAfter.target ?? null,
    },
    commentary: doc.commentary?.text ?? null,
    commentaryStatus: doc.commentary?.status ?? 'pending',
    commentaryModel: doc.commentary?.model ?? null,
    commentarySource: doc.commentary?.source ?? null,
    timestamp: doc.timestamp instanceof Date ? doc.timestamp.toISOString() : doc.timestamp,
  };
}
