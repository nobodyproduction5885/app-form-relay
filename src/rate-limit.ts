export type FormOperation =
  | "create_session"
  | "complete_form"
  | "get_response"
  | "delete_response";

export const FORM_OPERATION_COST: Record<FormOperation, number> = {
  create_session: 5,
  complete_form: 2,
  get_response: 1,
  delete_response: 2
};

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

interface PrincipalBucket {
  windowStartedAt: number;
  used: number;
  lastSeenAt: number;
}

export interface PrincipalRateLimiterOptions {
  windowMs: number;
  maxCost: number;
  clock?: () => number;
  maxTrackedPrincipals?: number;
}

/**
 * Process-local weighted limiter for defense in depth.
 *
 * Public deployments still need an edge/distributed limiter because this class
 * intentionally has no cross-process coordination.
 */
export class PrincipalRateLimiter {
  private readonly windowMs: number;
  private readonly maxCost: number;
  private readonly clock: () => number;
  private readonly maxTrackedPrincipals: number;
  private readonly buckets = new Map<string, PrincipalBucket>();
  private operations = 0;

  constructor(options: PrincipalRateLimiterOptions) {
    if (!Number.isInteger(options.windowMs) || options.windowMs < 1_000) {
      throw new Error("Rate-limit window must be an integer of at least 1000 milliseconds.");
    }
    if (!Number.isInteger(options.maxCost) || options.maxCost < 1) {
      throw new Error("Rate-limit maxCost must be a positive integer.");
    }
    const maxTrackedPrincipals = options.maxTrackedPrincipals ?? 10_000;
    if (!Number.isInteger(maxTrackedPrincipals) || maxTrackedPrincipals < 1) {
      throw new Error("Rate-limit maxTrackedPrincipals must be a positive integer.");
    }

    this.windowMs = options.windowMs;
    this.maxCost = options.maxCost;
    this.clock = options.clock ?? Date.now;
    this.maxTrackedPrincipals = maxTrackedPrincipals;
  }

  consume(principalId: string, cost: number): RateLimitDecision {
    if (!Number.isInteger(cost) || cost < 1 || cost > this.maxCost) {
      throw new Error("Rate-limit cost must be a positive integer no greater than maxCost.");
    }

    const now = this.clock();
    this.operations += 1;
    if (this.operations % 128 === 0) this.pruneExpired(now);

    let bucket = this.buckets.get(principalId);
    if (!bucket || now - bucket.windowStartedAt >= this.windowMs) {
      if (!bucket) this.ensureCapacity(now);
      bucket = {
        windowStartedAt: now,
        used: 0,
        lastSeenAt: now
      };
      this.buckets.set(principalId, bucket);
    }

    bucket.lastSeenAt = now;
    const retryAfterMs = Math.max(0, bucket.windowStartedAt + this.windowMs - now);
    if (bucket.used + cost > this.maxCost) {
      return {
        allowed: false,
        remaining: Math.max(0, this.maxCost - bucket.used),
        retryAfterMs
      };
    }

    bucket.used += cost;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxCost - bucket.used),
      retryAfterMs: 0
    };
  }

  trackedPrincipals(): number {
    return this.buckets.size;
  }

  private pruneExpired(now: number): void {
    for (const [principalId, bucket] of this.buckets) {
      if (now - bucket.windowStartedAt >= this.windowMs) {
        this.buckets.delete(principalId);
      }
    }
  }

  private ensureCapacity(now: number): void {
    if (this.buckets.size < this.maxTrackedPrincipals) return;
    this.pruneExpired(now);
    if (this.buckets.size < this.maxTrackedPrincipals) return;

    let oldestId: string | undefined;
    let oldestSeen = Number.POSITIVE_INFINITY;
    for (const [principalId, bucket] of this.buckets) {
      if (bucket.lastSeenAt < oldestSeen) {
        oldestSeen = bucket.lastSeenAt;
        oldestId = principalId;
      }
    }
    if (oldestId) this.buckets.delete(oldestId);
  }
}
