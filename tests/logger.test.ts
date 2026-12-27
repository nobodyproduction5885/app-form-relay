import assert from "node:assert/strict";
import test from "node:test";
import { Logger } from "../src/logger.ts";

function captureLog(action: () => void): Record<string, unknown> {
  const original = console.log;
  let line = "";
  console.log = (value?: unknown) => {
    line = String(value ?? "");
  };
  try {
    action();
  } finally {
    console.log = original;
  }
  return JSON.parse(line) as Record<string, unknown>;
}

test("logger redacts answer-bearing and credential fields by default", () => {
  const record = captureLog(() =>
    new Logger("test").info("redaction", {
      answers: { goal: "production" },
      displayAnswers: [{ value: "production" }],
      response: { responseId: "id", answers: { goal: "production" } },
      authorization: "Bearer hidden",
      safeCount: 3
    })
  );
  assert.equal(record.answers, "[REDACTED]");
  assert.equal(record.displayAnswers, "[REDACTED]");
  assert.equal(record.response, "[REDACTED]");
  assert.equal(record.authorization, "[REDACTED]");
  assert.equal(record.safeCount, 3);
});

test("logger redacts camelCase, snake_case, uppercase, and nested credential keys", () => {
  const record = captureLog(() =>
    new Logger("test").info("credential_redaction", {
      apiKey: "hidden",
      access_token: "hidden",
      CLIENT_SECRET: "hidden",
      nested: {
        proxySecret: "hidden",
        privateKey: "hidden",
        tokenCount: 42
      }
    })
  );
  assert.equal(record.apiKey, "[REDACTED]");
  assert.equal(record.access_token, "[REDACTED]");
  assert.equal(record.CLIENT_SECRET, "[REDACTED]");
  assert.deepEqual(record.nested, {
    proxySecret: "[REDACTED]",
    privateKey: "[REDACTED]",
    tokenCount: 42
  });
});

test("explicit answer logging does not unredact other sensitive fields", () => {
  const record = captureLog(() =>
    new Logger("test", true).info("diagnostic", {
      answers: { goal: "production" },
      secret: "hidden",
      clientSecret: "hidden",
      nested: { accessToken: "hidden" }
    })
  );
  assert.deepEqual(record.answers, { goal: "production" });
  assert.equal(record.secret, "[REDACTED]");
  assert.equal(record.clientSecret, "[REDACTED]");
  assert.deepEqual(record.nested, { accessToken: "[REDACTED]" });
});
