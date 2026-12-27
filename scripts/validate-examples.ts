import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  checkNativeCompatibility,
  validateAnswers,
  validateFormSpec
} from "../src/domain/core.ts";
import type { FormAnswers, FormSpec } from "../src/domain/types.ts";

interface FormEnvelope {
  form: FormSpec;
  requestId?: string;
}

async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, "utf8")) as T;
}

function formatIssues(issues: Array<{ path: string; message: string }>): string {
  return issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n");
}

async function main(): Promise<void> {
  const root = process.cwd();
  const project = await readJson<FormEnvelope>(path.join(root, "examples/project-intake.json"));
  const native = await readJson<FormEnvelope>(path.join(root, "examples/native-decision.json"));
  await readJson<unknown>(path.join(root, "examples/response.example.json"));

  for (const [name, envelope] of [
    ["project-intake.json", project],
    ["native-decision.json", native]
  ] as const) {
    const validation = validateFormSpec(envelope.form);
    assert.equal(
      validation.valid,
      true,
      `${name} is invalid:\n${formatIssues(validation.issues)}`
    );
    assert.ok(validation.spec, `${name} did not produce a normalized FormSpec.`);
  }

  const projectAnswers: FormAnswers = {
    primary_goal: "production",
    public_release: true,
    public_name: "Form Relay",
    priorities: ["security", "portability", "ux"],
    deployment: "public_cloud",
    target_date: "2026-10-01",
    budget_ceiling: 250,
    notes: "Portable MCP Apps implementation."
  };
  const answerValidation = validateAnswers(project.form, projectAnswers);
  assert.equal(
    answerValidation.valid,
    true,
    `Project example answers are invalid:\n${formatIssues(answerValidation.issues)}`
  );

  const nativeCompatibility = checkNativeCompatibility(native.form);
  assert.equal(
    nativeCompatibility.compatible,
    true,
    `Native example is incompatible:\n${formatIssues(nativeCompatibility.issues)}`
  );

  console.log("Validated 2 FormSpec examples, 1 answer set, and 1 response fixture.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
