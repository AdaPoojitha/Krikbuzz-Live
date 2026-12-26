import mongoose from 'mongoose';

export const PREDICTION_BUCKETS = Object.freeze(['0-5', '6-10', '11+']);
export const PREDICTION_STATUSES = Object.freeze(['pending', 'settled', 'void']);

const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    cycleId: {
      type: String,
      required: true,
      trim: true,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    over: {
      type: Number,
      required: true,
      min: 1,
      max: 20,
    },
    bucket: {
      type: String,
      enum: PREDICTION_BUCKETS,
      required: true,
    },
    status: {
      type: String,
      enum: PREDICTION_STATUSES,
      default: 'pending',
      required: true,
    },
    actualRuns: {
      type: Number,
      default: null,
    },
    actualBucket: {
      type: String,
      enum: [...PREDICTION_BUCKETS, null],
      default: null,
    },
    points: {
      type: Number,
      default: 0,
      required: true,
    },
    settledAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'predictions',
  }
);

// Enforces strictly one prediction per fan per over per match cycle.
predictionSchema.index(
  { userId: 1, matchId: 1, cycleId: 1, innings: 1, over: 1 },
  { unique: true }
);

// Supports fast settlement and crash recovery lookups.
predictionSchema.index({ matchId: 1, status: 1, cycleId: 1, innings: 1, over: 1 });

// Supports fast cumulative leaderboard aggregation per public matchId.
predictionSchema.index({ matchId: 1, status: 1, userId: 1 });

export const Prediction =
  mongoose.models.Prediction || mongoose.model('Prediction', predictionSchema);

export function serializePrediction(doc) {
  return {
    id: (doc._id ?? doc.id).toString(),
    userId: (doc.userId?._id ?? doc.userId).toString(),
    matchId: doc.matchId,
    cycleId: doc.cycleId,
    innings: doc.innings,
    over: doc.over,
    bucket: doc.bucket,
    status: doc.status,
    actualRuns: doc.actualRuns ?? null,
    actualBucket: doc.actualBucket ?? null,
    points: doc.points ?? 0,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    settledAt: doc.settledAt instanceof Date ? doc.settledAt.toISOString() : doc.settledAt ?? null,
  };
}
