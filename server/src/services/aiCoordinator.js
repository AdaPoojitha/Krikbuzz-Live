/**
 * Shared priority-aware AI request coordinator.
 *
 * Ensures background commentary batches NEVER starve interactive
 * chat moderation or Ask the Match requests.
 */
export function createAiCoordinator({ maxConcurrency = 2 } = {}) {
  let inFlight = 0;
  const highQueue = []; // chat moderation & ask-the-match
  const lowQueue = []; // background commentary batches

  const metrics = {
    succeeded: 0,
    failed: 0,
    retries: 0,
    rateLimited: 0,
  };

  function drain() {
    while (inFlight < maxConcurrency) {
      const next = highQueue.shift() || lowQueue.shift();
      if (!next) return;

      inFlight += 1;
      next
        .fn()
        .then((res) => {
          metrics.succeeded += 1;
          next.resolve(res);
        })
        .catch((err) => {
          metrics.failed += 1;
          if (err?.status === 429 || err?.code === 'RATE_LIMITED') {
            metrics.rateLimited += 1;
          }
          next.reject(err);
        })
        .finally(() => {
          inFlight -= 1;
          drain();
        });
    }
  }

  function schedule(fn, { priority = 'high' } = {}) {
    return new Promise((resolve, reject) => {
      const entry = { fn, resolve, reject };
      if (priority === 'low') {
        lowQueue.push(entry);
      } else {
        highQueue.push(entry);
      }
      drain();
    });
  }

  function recordRetry() {
    metrics.retries += 1;
  }

  function getMetrics() {
    return {
      inFlight,
      maxConcurrency,
      highQueueDepth: highQueue.length,
      lowQueueDepth: lowQueue.length,
      ...metrics,
    };
  }

  return { schedule, recordRetry, getMetrics };
}

export const defaultAiCoordinator = createAiCoordinator({ maxConcurrency: 2 });
