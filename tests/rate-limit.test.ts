import assert from "node:assert/strict";
import test from "node:test";
import { FORM_OPERATION_COST, PrincipalRateLimiter } from "../src/rate-limit.ts";

test("weighted principal limiter rejects excess cost and reports retry delay", () => {
  let now = 1_000;
  const limiter = new PrincipalRateLimiter({
    windowMs: 60_000,
    maxCost: 7,
    clock: () => now
  });

  assert.equal(limiter.consume("principal-a", FORM_OPERATION_COST.create_session).allowed, true);
  assert.equal(limiter.consume("principal-a", FORM_OPERATION_COST.complete_form).allowed, true);
  const rejected = limiter.consume("principal-a", FORM_OPERATION_COST.get_response);
  assert.equal(rejected.allowed, false);
  assert.equal(rejected.remaining, 0);
  assert.equal(rejected.retryAfterMs, 60_000);

  now += 60_000;
  const reset = limiter.consume("principal-a", FORM_OPERATION_COST.get_response);
  assert.equal(reset.allowed, true);
  assert.equal(reset.remaining, 6);
});

test("principal limiter isolates users and bounds tracked principal state", () => {
  let now = 10_000;
  const limiter = new PrincipalRateLimiter({
    windowMs: 1_000,
    maxCost: 10,
    maxTrackedPrincipals: 2,
    clock: () => now
  });

  assert.equal(limiter.consume("principal-a", 10).allowed, true);
  assert.equal(limiter.consume("principal-b", 10).allowed, true);
  assert.equal(limiter.consume("principal-b", 1).allowed, false);

  now += 500;
  assert.equal(limiter.consume("principal-c", 1).allowed, true);
  assert.equal(limiter.trackedPrincipals(), 2);

  // The oldest principal was evicted; this local limiter is intentionally a
  // bounded defense-in-depth layer rather than the production edge authority.
  assert.equal(limiter.consume("principal-a", 1).allowed, true);
});

test("principal limiter validates configuration and operation cost", () => {
  assert.throws(
    () => new PrincipalRateLimiter({ windowMs: 999, maxCost: 10 }),
    /at least 1000/
  );
  assert.throws(
    () => new PrincipalRateLimiter({ windowMs: 1_000, maxCost: 0 }),
    /positive integer/
  );

  const limiter = new PrincipalRateLimiter({ windowMs: 1_000, maxCost: 10 });
  assert.throws(() => limiter.consume("principal-a", 0), /positive integer/);
});
