/**
 * Concurrency-safe rolling-window per-user chat rate limiter.
 *
 * Default: 5 chat moderation attempts per rolling 10,000ms window per userId.
 * - Counts both allowed and 422-blocked attempts so abusive users cannot spam LLM quota.
 * - Synchronous check-and-record inside Node's event loop avoids async races.
 * - Periodically prunes expired user entries so memory stays bounded.
 *
 * Single-instance note: in-memory state resets on server restart and is local
 * to one Node.js process (multi-instance deployments would move this to Redis).
 */
export function createRollingChatRateLimiter({
  maxAttempts = 5,
  windowMs = 10000,
  maxTrackedUsers = 10000,
  nowFn = () => Date.now(),
} = {}) {
  const buckets = new Map();
  let checkCounter = 0;

  function pruneExpired(now) {
    const cutoff = now - windowMs;
    for (const [userId, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        buckets.delete(userId);
      } else {
        buckets.set(userId, fresh);
      }
    }
    // Hard bound guard against pathological memory growth.
    if (buckets.size > maxTrackedUsers) {
      const overflow = buckets.size - maxTrackedUsers;
      let removed = 0;
      for (const key of buckets.keys()) {
        buckets.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  function consume(userId) {
    const now = nowFn();
    checkCounter += 1;
    if (checkCounter % 100 === 0 || buckets.size > maxTrackedUsers) {
      pruneExpired(now);
    }

    const cutoff = now - windowMs;
    const prev = buckets.get(userId) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxAttempts) {
      const oldest = active[0];
      const retryAfterMs = Math.max(100, oldest + windowMs - now);
      const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
      buckets.set(userId, active);
      return { allowed: false, retryAfterSec, remaining: 0 };
    }

    active.push(now);
    buckets.set(userId, active);
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, maxAttempts - active.length),
    };
  }

  function getTrackedUserCount() {
    return buckets.size;
  }

  return { consume, pruneExpired, getTrackedUserCount };
}
