import assert from "node:assert/strict";
import test from "node:test";
import type { FormRenderPayload, FormResponse } from "../src/domain/types.ts";
import {
  toFormCompletionPayload,
  toFormDeletionPayload,
  toFormRenderResult,
  toFormResponsePayload,
  toPublicFormResponse
} from "../src/payloads.ts";
import { projectIntakeForm } from "./fixtures.ts";

function responseFixture(): FormResponse {
  return {
    schemaVersion: "1.0",
    responseId: "53f08bd0-c17f-4be5-b7f6-3f966c6e5a7e",
    sessionId: "9ea366f9-c074-4f35-9e48-85094fc83252",
    formId: "project-intake",
    formVersion: 1,
    specDigest: "spec-digest",
    status: "submitted",
    source: "widget",
    answers: { primary_goal: "production", priorities: ["security"] },
    displayAnswers: [
      {
        fieldId: "primary_goal",
        label: "What is the primary goal?",
        value: "production",
        displayValue: "Build for production"
      }
    ],
    summary: "Project intent and constraints was submitted.",
    submittedAt: "2026-08-22T20:00:00.000Z",
    expiresAt: "2026-08-29T20:00:00.000Z",
    idempotencyKey: "widget:submission-1",
    answerDigest: "answer-digest"
  };
}

test("render result exposes only concise model-visible metadata", () => {
  const payload: FormRenderPayload = {
    kind: "form_render",
    sessionId: "9ea366f9-c074-4f35-9e48-85094fc83252",
    specDigest: "spec-digest",
    expiresAt: "2026-08-22T20:30:00.000Z",
    form: projectIntakeForm()
  };
  const result = toFormRenderResult(payload);
  assert.deepEqual(result, {
    kind: "form_render",
    formId: "project-intake",
    formVersion: 1,
    title: "Project intent and constraints",
    fieldCount: 6
  });
  assert.equal("sessionId" in result, false);
  assert.equal("specDigest" in result, false);
  assert.equal("form" in result, false);
});

test("completion receipt omits internal session and digest fields", () => {
  const result = toFormCompletionPayload(responseFixture());
  assert.equal(result.kind, "form_completion");
  assert.equal(result.response.responseId, "53f08bd0-c17f-4be5-b7f6-3f966c6e5a7e");
  assert.equal("sessionId" in result.response, false);
  assert.equal("specDigest" in result.response, false);
  assert.equal("idempotencyKey" in result.response, false);
  assert.equal("answerDigest" in result.response, false);
  assert.equal("submittedAt" in result.response, false);
});

test("public response retains decisions but strips storage and retry metadata", () => {
  const source = responseFixture();
  const publicResponse = toPublicFormResponse(source);
  const payload = toFormResponsePayload(source);
  assert.equal(payload.kind, "form_response");
  assert.deepEqual(payload.response, publicResponse);
  assert.deepEqual(publicResponse.answers, source.answers);
  assert.deepEqual(publicResponse.displayAnswers, source.displayAnswers);
  for (const key of [
    "sessionId",
    "specDigest",
    "submittedAt",
    "expiresAt",
    "idempotencyKey",
    "answerDigest"
  ]) {
    assert.equal(key in publicResponse, false, `${key} must not be model-visible`);
  }
});

test("public response cloning prevents accidental mutation of canonical arrays", () => {
  const source = responseFixture();
  const publicResponse = toPublicFormResponse(source);
  (publicResponse.answers.priorities as string[]).push("ux");
  assert.deepEqual(source.answers.priorities, ["security"]);
});

test("deletion payload is a minimal idempotent receipt", () => {
  assert.deepEqual(
    toFormDeletionPayload({
      responseId: "53f08bd0-c17f-4be5-b7f6-3f966c6e5a7e",
      status: "deleted"
    }),
    {
      kind: "form_deletion",
      response: {
        responseId: "53f08bd0-c17f-4be5-b7f6-3f966c6e5a7e",
        status: "deleted"
      }
    }
  );
});
