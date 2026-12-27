import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { FormResponse, FormSession } from "../src/domain/types.ts";
import { FileFormStore } from "../src/storage/file.ts";
import { projectIntakeForm } from "./fixtures.ts";

test("persists sessions atomically and reopens them", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "form-relay-test-"));
  try {
    const session: FormSession = {
      sessionId: "00000000-0000-4000-8000-000000000001",
      requestId: "request:0001",
      form: projectIntakeForm(),
      specDigest: "digest",
      createdAt: "2026-08-22T12:00:00.000Z",
      expiresAt: "2099-08-22T13:00:00.000Z"
    };
    const first = new FileFormStore(directory);
    await first.initialize();
    await first.createSession("principal-a", session);
    await first.close();

    const raw = await readFile(path.join(directory, "form-relay-store.json"), "utf8");
    assert.match(raw, /project-intake/);

    const reopened = new FileFormStore(directory);
    await reopened.initialize();
    const loaded = await reopened.getSession("principal-a", session.sessionId);
    assert.equal(loaded?.form.title, session.form.title);
    assert.equal(await reopened.getSession("principal-b", session.sessionId), undefined);
    await reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("persists canonical response deletion across reopen", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "form-relay-delete-test-"));
  try {
    const session: FormSession = {
      sessionId: "00000000-0000-4000-8000-000000000001",
      requestId: "request:0001",
      form: projectIntakeForm(),
      specDigest: "digest",
      createdAt: "2026-08-22T12:00:00.000Z",
      expiresAt: "2099-08-22T13:00:00.000Z"
    };
    const response: FormResponse = {
      schemaVersion: "1.0",
      responseId: "00000000-0000-4000-8000-000000000101",
      sessionId: session.sessionId,
      formId: session.form.formId,
      formVersion: session.form.version,
      specDigest: session.specDigest,
      status: "cancelled",
      source: "widget",
      answers: {},
      displayAnswers: [],
      summary: "cancelled",
      submittedAt: "2026-08-22T12:01:00.000Z",
      expiresAt: "2099-08-29T12:01:00.000Z",
      idempotencyKey: "submit:0001",
      answerDigest: "answer-digest"
    };

    const first = new FileFormStore(directory);
    await first.initialize();
    await first.createSession("principal-a", session);
    await first.commitResponse("principal-a", response);
    assert.equal((await first.deleteResponse("principal-a", response.responseId)).kind, "deleted");
    await first.close();

    const reopened = new FileFormStore(directory);
    await reopened.initialize();
    assert.equal(await reopened.getResponse("principal-a", response.responseId), undefined);
    assert.equal(await reopened.getSession("principal-a", session.sessionId), undefined);
    const replacement = await reopened.createSession("principal-a", {
      ...session,
      sessionId: "00000000-0000-4000-8000-000000000002"
    });
    assert.equal(replacement.kind, "created");
    await reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
