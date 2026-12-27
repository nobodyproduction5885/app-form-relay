import assert from "node:assert/strict";
import test from "node:test";
import { FormRelayError } from "../src/errors.ts";
import { Logger } from "../src/logger.ts";
import { FormService } from "../src/service.ts";
import { MemoryFormStore } from "../src/storage/memory.ts";
import { projectIntakeForm } from "./fixtures.ts";

function idGenerator(): () => string {
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000101",
    "00000000-0000-4000-8000-000000000102"
  ];
  return () => ids.shift() ?? "00000000-0000-4000-8000-000000000999";
}

async function service(): Promise<FormService> {
  const store = new MemoryFormStore();
  await store.initialize();
  return new FormService(store, new Logger("test", false), {
    sessionTtlMs: 60 * 60 * 1_000,
    responseTtlMs: 7 * 24 * 60 * 60 * 1_000,
    clock: () => new Date("2099-08-22T12:00:00.000Z"),
    idGenerator: idGenerator()
  });
}

test("creates, validates, stores, and retrieves a canonical response", async () => {
  const forms = await service();
  const rendered = await forms.createSession(
    "principal-a",
    projectIntakeForm(),
    "request:0001"
  );
  const completed = await forms.completeForm("principal-a", {
    sessionId: rendered.sessionId,
    idempotencyKey: "submit:0001",
    status: "submitted",
    source: "widget",
    answers: {
      primary_goal: "production",
      public_release: true,
      priorities: ["security", "ux"],
      release_channel: "chatgpt"
    }
  });
  assert.equal(completed.status, "submitted");
  assert.equal(completed.answers.primary_goal, "production");
  assert.match(completed.summary, /Build for production/);
  assert.doesNotMatch(
    completed.summary,
    /00000000-0000-4000-8000-000000000101/,
    "Model-facing summaries must not repeat opaque response identifiers."
  );

  const retrieved = await forms.getResponse("principal-a", completed.responseId);
  assert.deepEqual(retrieved, completed);
});

test("prevents another principal from completing or reading a session", async () => {
  const forms = await service();
  const rendered = await forms.createSession(
    "principal-a",
    projectIntakeForm(),
    "request:0001"
  );
  await assert.rejects(
    forms.completeForm("principal-b", {
      sessionId: rendered.sessionId,
      idempotencyKey: "submit:0001",
      status: "cancelled",
      source: "widget"
    }),
    (error: unknown) => error instanceof FormRelayError && error.code === "session_not_found"
  );
});

test("returns the first canonical response for an idempotent retry", async () => {
  const forms = await service();
  const rendered = await forms.createSession(
    "principal-a",
    projectIntakeForm(),
    "request:0001"
  );
  const input = {
    sessionId: rendered.sessionId,
    idempotencyKey: "submit:0001",
    status: "cancelled" as const,
    source: "widget" as const
  };
  const first = await forms.completeForm("principal-a", input);
  const second = await forms.completeForm("principal-a", input);
  assert.equal(second.responseId, first.responseId);
});

test("rejects incomplete answers", async () => {
  const forms = await service();
  const rendered = await forms.createSession("principal-a", projectIntakeForm());
  await assert.rejects(
    forms.completeForm("principal-a", {
      sessionId: rendered.sessionId,
      idempotencyKey: "submit:0001",
      status: "submitted",
      source: "widget",
      answers: { public_release: false }
    }),
    (error: unknown) => error instanceof FormRelayError && error.code === "invalid_form_answers"
  );
});

test("deletes a canonical response idempotently without exposing prior existence", async () => {
  const forms = await service();
  const rendered = await forms.createSession(
    "principal-a",
    projectIntakeForm(),
    "request:0001"
  );
  const completed = await forms.completeForm("principal-a", {
    sessionId: rendered.sessionId,
    idempotencyKey: "submit:0001",
    status: "cancelled",
    source: "widget"
  });

  assert.deepEqual(await forms.deleteResponse("principal-a", completed.responseId), {
    responseId: completed.responseId,
    status: "deleted"
  });
  assert.deepEqual(await forms.deleteResponse("principal-a", completed.responseId), {
    responseId: completed.responseId,
    status: "deleted"
  });
  await assert.rejects(
    forms.getResponse("principal-a", completed.responseId),
    (error: unknown) => error instanceof FormRelayError && error.code === "response_not_found"
  );
});

test("enforces the process-local weighted principal operation budget", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const forms = new FormService(store, new Logger("test", false), {
    sessionTtlMs: 60 * 60 * 1_000,
    responseTtlMs: 7 * 24 * 60 * 60 * 1_000,
    rateLimitWindowMs: 60_000,
    rateLimitMaxCost: 5,
    clock: () => new Date("2099-08-22T12:00:00.000Z"),
    idGenerator: idGenerator()
  });

  await forms.createSession("principal-a", projectIntakeForm(), "request:0001");
  await assert.rejects(
    forms.createSession("principal-a", projectIntakeForm(), "request:0002"),
    (error: unknown) =>
      error instanceof FormRelayError &&
      error.code === "rate_limit_exceeded" &&
      error.statusCode === 429
  );

  // A different principal gets an independent budget.
  await forms.createSession("principal-b", projectIntakeForm(), "request:0001");
});
