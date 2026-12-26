import { EventEmitter } from 'node:events';

/**
 * Internal ordered post-commit match event bus.
 *
 * Publishes:
 * - Canonical `ball` events (strictly monotonic `seq`, post-commit only)
 * - Match lifecycle events (`over_started`, `over_completed`, `innings_completed`, `match_completed`)
 * - Non-ball `leaderboard` and `prediction_window` events (do NOT consume ball `seq`)
 */
class MatchEventBus extends EventEmitter {
  publishCommittedDelivery({ ball, match, lifecycleEvents = [] }) {
    const canonicalBallEvent = {
      type: 'ball',
      matchId: ball.matchId,
      seq: ball.seq,
      cycleId: ball.cycleId,
      cycleNumber: ball.cycleNumber,
      innings: ball.innings,
      over: ball.over,
      delivery: ball.delivery,
      legal: ball.legal,
      ball,
      score: ball.scoreAfter,
      matchStatus: match.status,
      timestamp: ball.timestamp,
    };

    this.emit('ball', canonicalBallEvent);
    this.emit(`ball:${ball.matchId}`, canonicalBallEvent);

    for (const event of lifecycleEvents) {
      this.emit(event.type, event);
      this.emit('lifecycle', event);
    }
  }

  publishLeaderboardUpdate({ matchId, leaderboard }) {
    this.emit('leaderboard', {
      type: 'leaderboard',
      matchId,
      leaderboard,
    });
  }

  publishPredictionWindow({ matchId, window }) {
    this.emit('prediction_window', {
      type: 'prediction_window',
      matchId,
      window,
    });
  }

  publishChatMessage({ matchId, message }) {
    this.emit('chat', {
      type: 'chat',
      matchId,
      message,
    });
  }

  publishCommentary({ matchId, seq, commentary, model, source = null, generatedAt }) {
    this.emit('commentary', {
      type: 'commentary',
      matchId,
      seq,
      commentary,
      model,
      source,
      generatedAt,
    });
  }
}

export const matchEventBus = new MatchEventBus();
matchEventBus.setMaxListeners(50);
