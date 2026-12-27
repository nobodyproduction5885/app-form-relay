import assert from "node:assert/strict";
import test from "node:test";
import type { FormResponse, FormSession } from "../src/domain/types.ts";
import { MemoryFormStore } from "../src/storage/memory.ts";
import { projectIntakeForm } from "./fixtures.ts";

function session(sessionId: string, requestId = "request:0001"): FormSession {
  return {
    sessionId,
    requestId,
    form: projectIntakeForm(),
    specDigest: "spec-digest",
    createdAt: "2026-08-22T12:00:00.000Z",
    expiresAt: "2099-08-22T13:00:00.000Z"
  };
}

function response(sessionId: string, responseId: string, key: string): FormResponse {
  return {
    schemaVersion: "1.0",
    responseId,
    sessionId,
    formId: "project-intake",
    formVersion: 1,
    specDigest: "spec-digest",
    status: "submitted",
    source: "widget",
    answers: { primary_goal: "prototype" },
    displayAnswers: [],
    summary: "submitted",
    submittedAt: "2026-08-22T12:01:00.000Z",
    expiresAt: "2099-08-28T12:01:00.000Z",
    idempotencyKey: key,
    answerDigest: "answer-digest"
  };
}

test("isolates sessions by authenticated principal", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  await store.createSession("principal-a", session("00000000-0000-4000-8000-000000000001"));
  assert.ok(await store.getSession("principal-a", "00000000-0000-4000-8000-000000000001"));
  assert.equal(
    await store.getSession("principal-b", "00000000-0000-4000-8000-000000000001"),
    undefined
  );
});

test("replays session creation for the same principal, request key, and digest", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const first = await store.createSession(
    "principal-a",
    session("00000000-0000-4000-8000-000000000001")
  );
  const second = await store.createSession(
    "principal-a",
    session("00000000-0000-4000-8000-000000000002")
  );
  assert.equal(first.kind, "created");
  assert.equal(second.kind, "existing");
  assert.equal(second.session?.sessionId, first.session?.sessionId);
});

test("allows the same request key for different principals", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const first = await store.createSession(
    "principal-a",
    session("00000000-0000-4000-8000-000000000001")
  );
  const second = await store.createSession(
    "principal-b",
    session("00000000-0000-4000-8000-000000000002")
  );
  assert.equal(first.kind, "created");
  assert.equal(second.kind, "created");
});

test("commits responses idempotently and rejects conflicting completion", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  await store.createSession("principal-a", session(sessionId));

  const first = await store.commitResponse(
    "principal-a",
    response(sessionId, "00000000-0000-4000-8000-000000000101", "submit:0001")
  );
  const retry = await store.commitResponse(
    "principal-a",
    response(sessionId, "00000000-0000-4000-8000-000000000102", "submit:0001")
  );
  assert.equal(first.kind, "created");
  assert.equal(retry.kind, "existing");
  assert.equal(retry.response?.responseId, first.response?.responseId);

  const conflicting = response(
    sessionId,
    "00000000-0000-4000-8000-000000000103",
    "submit:0002"
  );
  conflicting.answerDigest = "different";
  const conflict = await store.commitResponse("principal-a", conflicting);
  assert.equal(conflict.kind, "conflict");
});

test("keeps canonical responses private to the principal", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const responseId = "00000000-0000-4000-8000-000000000101";
  await store.createSession("principal-a", session(sessionId));
  await store.commitResponse(
    "principal-a",
    response(sessionId, responseId, "submit:0001")
  );
  assert.ok(await store.getResponse("principal-a", responseId));
  assert.equal(await store.getResponse("principal-b", responseId), undefined);
});

test("prunes expired sessions and responses", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const expired = session("00000000-0000-4000-8000-000000000001");
  expired.expiresAt = "2026-08-22T12:00:00.000Z";
  await store.createSession("principal-a", expired);
  const pruned = await store.prune(new Date("2026-08-22T14:00:00.000Z"));
  assert.equal(pruned.sessions, 1);
});

test("deletes a canonical response and all session and replay references", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const responseId = "00000000-0000-4000-8000-000000000101";
  await store.createSession("principal-a", session(sessionId));
  await store.commitResponse(
    "principal-a",
    response(sessionId, responseId, "submit:0001")
  );

  const deleted = await store.deleteResponse("principal-a", responseId);
  assert.equal(deleted.kind, "deleted");
  assert.equal(await store.getResponse("principal-a", responseId), undefined);
  assert.equal(await store.getSession("principal-a", sessionId), undefined);

  const replacement = await store.createSession(
    "principal-a",
    session("00000000-0000-4000-8000-000000000002")
  );
  assert.equal(replacement.kind, "created", "Deletion must release the request id index.");
});

test("deletion is idempotent and does not disclose another principal's response", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const responseId = "00000000-0000-4000-8000-000000000101";
  await store.createSession("principal-a", session(sessionId));
  await store.commitResponse(
    "principal-a",
    response(sessionId, responseId, "submit:0001")
  );

  const foreign = await store.deleteResponse("principal-b", responseId);
  assert.equal(foreign.kind, "missing");
  assert.ok(await store.getResponse("principal-a", responseId));

  assert.equal((await store.deleteResponse("principal-a", responseId)).kind, "deleted");
  assert.equal((await store.deleteResponse("principal-a", responseId)).kind, "missing");
});

test("pruning an expired response also removes its still-live session references", async () => {
  const store = new MemoryFormStore();
  await store.initialize();
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const responseId = "00000000-0000-4000-8000-000000000101";
  const liveSession = session(sessionId);
  liveSession.expiresAt = "2099-08-22T13:00:00.000Z";
  const expiredResponse = response(sessionId, responseId, "submit:0001");
  expiredResponse.expiresAt = "2026-08-22T12:30:00.000Z";
  await store.createSession("principal-a", liveSession);
  await store.commitResponse("principal-a", expiredResponse);

  const pruned = await store.prune(new Date("2026-08-22T14:00:00.000Z"));
  assert.equal(pruned.responses, 1);
  assert.equal(pruned.sessions, 1);
  assert.equal(await store.getSession("principal-a", sessionId), undefined);
});
