import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDisplayAnswers,
  checkNativeCompatibility,
  computeVisibility,
  normalizeFormSpec,
  sanitizeAnswers,
  stableStringify,
  toNativeRequestedSchema,
  validateAnswers,
  validateFormSpec
} from "../src/domain/core.ts";
import { projectIntakeForm } from "./fixtures.ts";

test("validates and normalizes a complete FormSpec", () => {
  const validation = validateFormSpec(projectIntakeForm());
  assert.equal(validation.valid, true);
  assert.ok(validation.spec);
  assert.equal(validation.spec.submitLabel, "Use these decisions");
  assert.equal(validation.spec.presentation?.persistDraft, false);
});

test("rejects sensitive credential fields", () => {
  const form = projectIntakeForm();
  form.fields[0] = {
    id: "api_key",
    type: "short_text",
    label: "API key",
    required: true
  };
  form.pages![0]!.fieldIds[0] = "api_key";
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, false);
  assert.ok(validation.issues.some((item) => item.code === "sensitive_field_forbidden"));
});

test("rejects authentication codes and government identifiers", () => {
  for (const label of ["One-time password", "Passport number", "Driver's license number"]) {
    const form = projectIntakeForm();
    form.fields[0] = { id: "restricted_value", type: "short_text", label };
    form.pages![0]!.fieldIds[0] = "restricted_value";
    const result = validateFormSpec(form);
    assert.equal(result.valid, false);
    assert.ok(result.issues.some((item) => item.code === "sensitive_field_forbidden"));
  }
});

test("rejects sensitive intent hidden in help text", () => {
  const form = projectIntakeForm();
  form.fields[0]!.helpText = "Paste your access token here.";
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, false);
  assert.ok(validation.issues.some((item) => item.code === "sensitive_field_forbidden"));
});


test("rejects protected health, regulated sensitive, and raw location fields", () => {
  for (const label of [
    "Describe your medical history",
    "Health insurance member ID",
    "Political affiliation",
    "Current city",
    "GPS coordinates"
  ]) {
    const form = projectIntakeForm();
    form.fields[0] = { id: "restricted_value", type: "short_text", label };
    form.pages![0]!.fieldIds[0] = "restricted_value";
    const validation = validateFormSpec(form);
    assert.equal(validation.valid, false, label);
    assert.ok(
      validation.issues.some((item) => item.code === "sensitive_field_forbidden"),
      label
    );
  }
});

test("rejects invalid and unreachable defaults", () => {
  const unknownChoice = projectIntakeForm();
  unknownChoice.fields[0]!.defaultValue = "not-an-option";
  const unknownValidation = validateFormSpec(unknownChoice);
  assert.equal(unknownValidation.valid, false);
  assert.ok(
    unknownValidation.issues.some((item) => item.code === "invalid_default_unknown_option")
  );

  const outsideNumberRange = projectIntakeForm();
  outsideNumberRange.fields.find((field) => field.id === "budget")!.defaultValue = 1001;
  const numberValidation = validateFormSpec(outsideNumberRange);
  assert.equal(numberValidation.valid, false);
  assert.ok(
    numberValidation.issues.some((item) => item.code === "invalid_default_above_maximum")
  );
});

test("rejects impossible choice constraints", () => {
  const form = projectIntakeForm();
  const priorities = form.fields.find((field) => field.id === "priorities")!;
  priorities.options = priorities.options!.map((option, index) => ({
    ...option,
    disabled: index > 0
  }));
  priorities.validation = { minSelections: 2, maxSelections: 4 };
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, false);
  assert.ok(validation.issues.some((item) => item.code === "unreachable_minimum"));
  assert.ok(validation.issues.some((item) => item.code === "ineffective_maximum"));
});

test("validates conditional values against their source field", () => {
  const wrongType = projectIntakeForm();
  wrongType.fields.find((field) => field.id === "release_channel")!.visibleWhen!.value =
    "yes";
  const wrongTypeValidation = validateFormSpec(wrongType);
  assert.equal(wrongTypeValidation.valid, false);
  assert.ok(
    wrongTypeValidation.issues.some((item) => item.code === "invalid_condition_value")
  );

  const unknownOption = projectIntakeForm();
  unknownOption.fields.find((field) => field.id === "notes")!.visibleWhen = {
    fieldId: "priorities",
    operator: "includes",
    value: "not-an-option"
  };
  const optionValidation = validateFormSpec(unknownOption);
  assert.equal(optionValidation.valid, false);
  assert.ok(
    optionValidation.issues.some((item) => item.code === "unknown_condition_option")
  );
});

test("requires every field to be assigned to exactly one page", () => {
  const form = projectIntakeForm();
  form.pages![1]!.fieldIds = form.pages![1]!.fieldIds.filter((id) => id !== "notes");
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, false);
  assert.ok(validation.issues.some((item) => item.code === "invalid_page_assignment"));
});

test("computes conditional visibility from earlier answers", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const privateVisibility = computeVisibility(spec, { public_release: false });
  const publicVisibility = computeVisibility(spec, { public_release: true });
  assert.equal(privateVisibility.get("release_channel"), false);
  assert.equal(publicVisibility.get("release_channel"), true);
});

test("removes hidden answers before canonical storage", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const sanitized = sanitizeAnswers(spec, {
    public_release: false,
    release_channel: "chatgpt"
  });
  assert.deepEqual(sanitized, { public_release: false });
});

test("treats false as a valid required boolean answer", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const result = validateAnswers(spec, {
    primary_goal: "production",
    public_release: false,
    priorities: ["security"]
  });
  assert.equal(result.valid, true);
  assert.equal(result.answers.public_release, false);
  assert.equal("release_channel" in result.answers, false);
});

test("requires the conditional field when its condition is true", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const result = validateAnswers(spec, {
    primary_goal: "production",
    public_release: true,
    priorities: ["security"]
  });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((item) => item.path === "answers.release_channel"));
});

test("validates selection bounds and unknown options", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const tooMany = validateAnswers(spec, {
    primary_goal: "production",
    public_release: false,
    priorities: ["speed", "security", "portability", "ux"]
  });
  assert.equal(tooMany.valid, false);
  assert.ok(tooMany.issues.some((item) => item.code === "too_many_selections"));

  const unknown = validateAnswers(spec, {
    primary_goal: "invalid",
    public_release: false,
    priorities: ["security"]
  });
  assert.ok(unknown.issues.some((item) => item.code === "unknown_option"));
});

test("creates human-readable display values", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const display = buildDisplayAnswers(spec, {
    primary_goal: "prototype",
    public_release: false,
    priorities: ["security", "ux"]
  });
  assert.deepEqual(display[0]?.displayValue, "Build a prototype");
  assert.deepEqual(display[2]?.displayValue, ["Security", "User experience"]);
});

test("marks conditional forms incompatible with native elicitation", () => {
  const spec = normalizeFormSpec(projectIntakeForm());
  const compatibility = checkNativeCompatibility(spec);
  assert.equal(compatibility.compatible, false);
  assert.ok(compatibility.issues.some((item) => item.code === "native_conditions_unsupported"));
  assert.throws(() => toNativeRequestedSchema(spec));
});

test("translates a flat form into native elicitation schema", () => {
  const form = projectIntakeForm();
  form.fields = form.fields.filter((field) => field.id !== "release_channel");
  form.pages = undefined;
  form.presentation = { mode: "single_page" };
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, true);
  const native = toNativeRequestedSchema(validation.spec!);
  assert.equal(native.type, "object");
  assert.equal(native.properties.public_release?.type, "boolean");
  const priorities = native.properties.priorities;
  assert.equal(priorities?.type, "array");
  if (priorities?.type === "array") {
    assert.equal(priorities.items.anyOf[0]?.title, "Development speed");
  }
});

test("rejects disabled fields from native elicitation and warns about step validation", () => {
  const form = projectIntakeForm();
  form.fields = form.fields.filter((field) => field.id !== "release_channel");
  form.pages = undefined;
  form.presentation = { mode: "single_page" };
  form.fields[0]!.disabled = true;
  form.fields[0]!.defaultValue = "prototype";
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, true);
  const compatibility = checkNativeCompatibility(validation.spec!);
  assert.equal(compatibility.compatible, false);
  assert.ok(
    compatibility.issues.some((item) => item.code === "native_disabled_unsupported")
  );
  assert.ok(
    compatibility.issues.some((item) => item.code === "native_step_not_preserved")
  );
});

test("stableStringify is deterministic across key order", () => {
  assert.equal(
    stableStringify({ b: 2, a: { d: 4, c: 3 } }),
    stableStringify({ a: { c: 3, d: 4 }, b: 2 })
  );
});


test("rejects aggregate answer payloads above the protocol-safe limit", () => {
  const form = {
    schemaVersion: "1.0" as const,
    formId: "large-answer-form",
    version: 1,
    title: "Large answer form",
    fields: Array.from({ length: 7 }, (_, index) => ({
      id: `field_${index + 1}`,
      type: "long_text" as const,
      label: `Field ${index + 1}`
    }))
  };
  const validation = validateFormSpec(form);
  assert.equal(validation.valid, true);
  const answers = Object.fromEntries(
    form.fields.map((field) => [field.id, "x".repeat(10_000)])
  );
  const result = validateAnswers(validation.spec!, answers);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((item) => item.code === "payload_too_large"));
});
