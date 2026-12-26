import mongoose from 'mongoose';

const batterStatSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    runs: { type: Number, default: 0 },
    balls: { type: Number, default: 0 },
    fours: { type: Number, default: 0 },
    sixes: { type: Number, default: 0 },
    out: { type: Boolean, default: false },
    dismissal: { type: String, default: null },
  },
  { _id: false }
);

const bowlerStatSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    legalBalls: { type: Number, default: 0 },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    overs: { type: String, default: '0.0' },
  },
  { _id: false }
);

const scoreSummarySchema = new mongoose.Schema(
  {
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    legalBalls: { type: Number, default: 0 },
    overs: { type: String, default: '0.0' },
    runRate: { type: Number, default: 0 },
  },
  { _id: false }
);

const inningsSummarySchema = new mongoose.Schema(
  {
    team: { type: String, required: true },
    runs: { type: Number, required: true },
    wickets: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
    overs: { type: String, required: true },
    runRate: { type: Number, required: true },
  },
  { _id: false }
);

const teamSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    shortName: { type: String, required: true },
    players: { type: [String], required: true },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, trim: true },
    title: { type: String, required: true },
    format: { type: String, enum: ['T20'], default: 'T20' },
    simulated: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['live', 'completed'],
      default: 'live',
      required: true,
    },
    cycleId: { type: String, required: true },
    cycleNumber: { type: Number, required: true, min: 1 },
    teams: {
      home: { type: teamSchema, required: true },
      away: { type: teamSchema, required: true },
    },
    innings: { type: Number, enum: [1, 2], default: 1, required: true },
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    score: { type: scoreSummarySchema, required: true },
    innings1Summary: { type: inningsSummarySchema, default: null },
    target: { type: Number, default: null },
    striker: { type: String, required: true },
    nonStriker: { type: String, required: true },
    currentBowler: { type: String, required: true },
    nextBatterIndex: { type: Number, default: 2 },
    bowlerIndex: { type: Number, default: 0 },
    currentOverRuns: { type: Number, default: 0 },
    currentOverDelivery: { type: Number, default: 0 },
    batterStats: { type: [batterStatSchema], default: [] },
    bowlerStats: { type: [bowlerStatSchema], default: [] },
    result: { type: String, default: null },
    // Strictly monotonic per matchId; never reset across repeated match cycles.
    lastSeq: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    collection: 'matches',
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret.matchId;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

matchSchema.index({ matchId: 1 }, { unique: true });

export const Match = mongoose.models.Match || mongoose.model('Match', matchSchema);

export function serializeMatch(doc) {
  return {
    id: doc.matchId,
    matchId: doc.matchId,
    title: doc.title,
    format: doc.format,
    simulated: doc.simulated,
    status: doc.status,
    cycleId: doc.cycleId,
    cycleNumber: doc.cycleNumber,
    teams: doc.teams,
    innings: doc.innings,
    battingTeam: doc.battingTeam,
    bowlingTeam: doc.bowlingTeam,
    score: {
      runs: doc.score.runs,
      wickets: doc.score.wickets,
      legalBalls: doc.score.legalBalls,
      overs: doc.score.overs,
      runRate: doc.score.runRate,
    },
    innings1Summary: doc.innings1Summary
      ? {
          team: doc.innings1Summary.team,
          runs: doc.innings1Summary.runs,
          wickets: doc.innings1Summary.wickets,
          legalBalls: doc.innings1Summary.legalBalls,
          overs: doc.innings1Summary.overs,
          runRate: doc.innings1Summary.runRate,
        }
      : null,
    target: doc.target,
    striker: doc.striker,
    nonStriker: doc.nonStriker,
    currentBowler: doc.currentBowler,
    currentOverRuns: doc.currentOverRuns,
    batterStats: (doc.batterStats || []).map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      out: b.out,
      dismissal: b.dismissal,
    })),
    bowlerStats: (doc.bowlerStats || []).map((bw) => ({
      name: bw.name,
      legalBalls: bw.legalBalls,
      runs: bw.runs,
      wickets: bw.wickets,
      overs: bw.overs,
    })),
    result: doc.result,
    lastSeq: doc.lastSeq,
    updatedAt: doc.updatedAt,
  };
}
