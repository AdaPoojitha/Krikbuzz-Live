import { EventEmitter } from 'node:events';

/**
 * Internal ordered post-commit match event bus.
 *
 * Phase 4 will subscribe here to fan out committed balls and lifecycle events
 * over native WebSockets (`/ws?matchId=<id>&since=<seq>`).
 * No uncommitted deliveries are ever published to this emitter.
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
}

export const matchEventBus = new MatchEventBus();
matchEventBus.setMaxListeners(50);
