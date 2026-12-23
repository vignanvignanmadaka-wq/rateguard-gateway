/**
 * Token-bucket rate limiter keyed by client IP or API key.
 */
export class TokenBucketLimiter {
  constructor({ capacity = 20, refillPerSec = 2, now = () => Date.now() } = {}) {
    if (capacity <= 0 || refillPerSec <= 0) {
      throw new Error('capacity and refillPerSec must be positive numbers');
    }
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this.now = now;
    this.buckets = new Map();
  }

  _getBucket(key, currentMs) {
    const existing = this.buckets.get(key);
    if (!existing) {
      const fresh = { tokens: this.capacity, lastRefillMs: currentMs, hits: 0, blocked: 0 };
      this.buckets.set(key, fresh);
      return fresh;
    }
    const elapsedSec = Math.max(0, (currentMs - existing.lastRefillMs) / 1000);
    existing.tokens = Math.min(this.capacity, existing.tokens + elapsedSec * this.refillPerSec);
    existing.lastRefillMs = currentMs;
    return existing;
  }

  consume(key, cost = 1) {
    const currentMs = this.now();
    const bucket = this._getBucket(key, currentMs);
    bucket.hits += 1;

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      const missingTokens = this.capacity - bucket.tokens;
      const resetSec = Math.ceil(missingTokens / this.refillPerSec);
      return {
        allowed: true,
        limit: this.capacity,
        remaining: Math.floor(bucket.tokens),
        resetSec,
        retryAfterSec: 0,
      };
    }

    bucket.blocked += 1;
    const deficit = cost - bucket.tokens;
    const retryAfterSec = Math.max(1, Math.ceil(deficit / this.refillPerSec));
    const resetSec = Math.ceil((this.capacity - bucket.tokens) / this.refillPerSec);
    return {
      allowed: false,
      limit: this.capacity,
      remaining: 0,
      resetSec,
      retryAfterSec,
    };
  }

  inspect(key) {
    const currentMs = this.now();
    const bucket = this._getBucket(key, currentMs);
    return {
      key,
      limit: this.capacity,
      remaining: Math.floor(bucket.tokens),
      refillPerSec: this.refillPerSec,
      totalRequests: bucket.hits,
      blockedRequests: bucket.blocked,
    };
  }
}
