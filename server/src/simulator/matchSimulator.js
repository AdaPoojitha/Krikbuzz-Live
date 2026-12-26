import { DEMO_MATCH_ID } from '../utils/scoringEngine.js';
import { simulateNextDelivery } from '../services/simulation.service.js';

/**
 * Single-instance automatic ball simulator driving the always-live `demo` match.
 * Uses chained setTimeout (not setInterval) so async ticks can never overlap.
 */
export class MatchSimulator {
  constructor({ matchId = DEMO_MATCH_ID, intervalMs = 2800, rng = Math.random } = {}) {
    this.matchId = matchId;
    this.intervalMs = intervalMs;
    this.rng = rng;
    this.running = false;
    this.timer = null;
    this.inFlight = null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    console.log(
      `[simulator] Started for match "${this.matchId}" (interval=${this.intervalMs}ms)`
    );
    this._scheduleNext(this.intervalMs);
  }

  _scheduleNext(delayMs) {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this._tick();
    }, Math.max(0, delayMs));
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  async _tick() {
    if (!this.running) return;
    const startedAt = Date.now();
    this.inFlight = (async () => {
      try {
        await simulateNextDelivery(this.matchId, { rng: this.rng });
      } catch (err) {
        console.error(
          `[simulator] Tick error for match "${this.matchId}":`,
          err instanceof Error ? err.message : err
        );
      }
    })();

    await this.inFlight;
    this.inFlight = null;

    if (this.running) {
      const elapsed = Date.now() - startedAt;
      const nextDelay = Math.max(0, this.intervalMs - elapsed);
      this._scheduleNext(nextDelay);
    }
  }

  async stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
    console.log(`[simulator] Stopped for match "${this.matchId}"`);
  }
}
