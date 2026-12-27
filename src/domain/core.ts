import {
  FORM_SCHEMA_VERSION,
  type AnswerValidation,
  type ChoiceOption,
  type DisplayAnswer,
  type FormAnswer,
  type FormAnswers,
  type FormField,
  type FormIssue,
  type FormResponse,
  type FormSpec,
  type FormSpecValidation,
  type NativeCompatibility,
  type NativePrimitiveSchema,
  type NativeRequestedSchema,
  type VisibilityCondition
} from "./types.ts";

export const FORM_LIMITS = Object.freeze({
  maxPayloadBytes: 64 * 1024,
  maxFields: 30,
  maxPages: 10,
  maxOptionsPerField: 50,
  maxTitleLength: 160,
  maxDescriptionLength: 2_000,
  maxLabelLength: 200,
  maxHelpTextLength: 1_000,
  maxPlaceholderLength: 300,
  maxStringAnswerLength: 10_000,
  maxOptionValueLength: 80,
  maxOptionLabelLength: 200
});

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENSITIVE_FIELD_PATTERN =
  /\b(password|passcode|pin code|api[- ]?key|access token|refresh token|authentication code|one[- ]time (?:password|code)|otp|mfa code|2fa code|recovery code|secret key|private key|seed phrase|credit card|debit card|card number|cvv|cvc|social security|ssn|taxpayer identification|passport(?: number)?|driver'?s license(?: number)?|national id|government id|routing number|bank account|wallet private key|medical history|medical record|health condition|health insurance|insurance member(?: id)?|diagnos(?:is|es)|symptoms?|medications?|prescriptions?|treatment history|patient(?: id| number)|blood type|genetic data|biometric data|race|racial identity|ethnicity|ethnic origin|religion|religious beliefs?|sexual orientation|gender identity|political opinions?|political affiliation|trade union|union membership|home address|street address|precise location|current location|latitude|longitude|gps coordinates?|geographic coordinates?|city|postal code|zip code)\b/i;

function issue(
  code: string,
  message: string,
  path: string,
  severity: "error" | "warning" = "error"
): FormIssue {
  return { code, message, path, severity };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function cleanOptionalText(value: string | undefined): string | undefined {
  const cleaned = value?.trim();
  return cleaned ? cleaned : undefined;
}

function cloneAnswer(value: FormAnswer | undefined): FormAnswer | undefined {
  return Array.isArray(value) ? [...value] : value;
}

function normalizeOption(option: ChoiceOption): ChoiceOption {
  return {
    value: option.value.trim(),
    label: option.label.trim(),
    ...(cleanOptionalText(option.description)
      ? { description: cleanOptionalText(option.description) }
      : {}),
    ...(option.disabled ? { disabled: true } : {})
  };
}

function normalizeField(field: FormField): FormField {
  return {
    id: field.id.trim(),
    type: field.type,
    label: field.label.trim(),
    ...(cleanOptionalText(field.helpText)
      ? { helpText: cleanOptionalText(field.helpText) }
      : {}),
    ...(field.required ? { required: true } : {}),
    ...(field.disabled ? { disabled: true } : {}),
    ...(field.defaultValue !== undefined
      ? { defaultValue: cloneAnswer(field.defaultValue) }
      : {}),
    ...(cleanOptionalText(field.placeholder)
      ? { placeholder: cleanOptionalText(field.placeholder) }
      : {}),
    ...(field.options ? { options: field.options.map(normalizeOption) } : {}),
    ...(field.validation ? { validation: { ...field.validation } } : {}),
    ...(field.visibleWhen
      ? {
          visibleWhen: {
            ...field.visibleWhen,
            fieldId: field.visibleWhen.fieldId.trim(),
            ...(field.visibleWhen.value !== undefined
              ? { value: cloneAnswer(field.visibleWhen.value) }
              : {})
          }
        }
      : {})
  };
}

export function normalizeFormSpec(spec: FormSpec): FormSpec {
  const presentation = {
    mode: spec.presentation?.mode ?? (spec.pages?.length ? "stepper" : "single_page"),
    density: spec.presentation?.density ?? "comfortable",
    showProgress: spec.presentation?.showProgress ?? Boolean(spec.pages?.length),
    reviewBeforeSubmit: spec.presentation?.reviewBeforeSubmit ?? false,
    persistDraft: spec.presentation?.persistDraft ?? false
  } as const;

  return {
    schemaVersion: FORM_SCHEMA_VERSION,
    formId: spec.formId.trim(),
    version: spec.version,
    title: spec.title.trim(),
    ...(cleanOptionalText(spec.description)
      ? { description: cleanOptionalText(spec.description) }
      : {}),
    submitLabel: cleanOptionalText(spec.submitLabel) ?? "Submit",
    cancelLabel: cleanOptionalText(spec.cancelLabel) ?? "Cancel",
    fields: spec.fields.map(normalizeField),
    ...(spec.pages
      ? {
          pages: spec.pages.map((page) => ({
            id: page.id.trim(),
            title: page.title.trim(),
            ...(cleanOptionalText(page.description)
              ? { description: cleanOptionalText(page.description) }
              : {}),
            fieldIds: page.fieldIds.map((fieldId) => fieldId.trim())
          }))
        }
      : {}),
    presentation
  };
}

function validateText(
  value: string | undefined,
  path: string,
  label: string,
  maxLength: number,
  issues: FormIssue[],
  required = false
): void {
  if (value === undefined || value.trim().length === 0) {
    if (required) {
      issues.push(issue("required", `${label} is required.`, path));
    }
    return;
  }
  if (value.length > maxLength) {
    issues.push(
      issue(
        "too_long",
        `${label} must be ${maxLength} characters or fewer.`,
        path
      )
    );
  }
}

function valueMatchesFieldType(value: FormAnswer, field: FormField): boolean {
  if (value === null) return !field.required;
  switch (field.type) {
    case "short_text":
    case "long_text":
    case "email":
    case "single_choice":
    case "date":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "multi_choice":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
  }
}

function validateOption(
  option: ChoiceOption,
  fieldIndex: number,
  optionIndex: number,
  issues: FormIssue[]
): void {
  const base = `fields[${fieldIndex}].options[${optionIndex}]`;
  validateText(
    option.value,
    `${base}.value`,
    "Option value",
    FORM_LIMITS.maxOptionValueLength,
    issues,
    true
  );
  validateText(
    option.label,
    `${base}.label`,
    "Option label",
    FORM_LIMITS.maxOptionLabelLength,
    issues,
    true
  );
  validateText(
    option.description,
    `${base}.description`,
    "Option description",
    FORM_LIMITS.maxHelpTextLength,
    issues
  );
}

function validateFieldValidation(
  field: FormField,
  fieldIndex: number,
  issues: FormIssue[]
): void {
  const validation = field.validation;
  if (!validation) return;
  const path = `fields[${fieldIndex}].validation`;

  for (const [key, value] of Object.entries(validation)) {
    if (value === undefined || typeof value === "boolean") continue;
    if (!Number.isFinite(value)) {
      issues.push(issue("not_finite", `${key} must be finite.`, `${path}.${key}`));
    }
  }

  if (
    validation.minLength !== undefined &&
    (!Number.isInteger(validation.minLength) || validation.minLength < 0)
  ) {
    issues.push(
      issue("invalid_limit", "minLength must be a non-negative integer.", `${path}.minLength`)
    );
  }
  if (
    validation.maxLength !== undefined &&
    (!Number.isInteger(validation.maxLength) || validation.maxLength < 1)
  ) {
    issues.push(
      issue("invalid_limit", "maxLength must be a positive integer.", `${path}.maxLength`)
    );
  }
  if (
    validation.minLength !== undefined &&
    validation.maxLength !== undefined &&
    validation.minLength > validation.maxLength
  ) {
    issues.push(issue("invalid_range", "minLength cannot exceed maxLength.", path));
  }
  if (
    validation.minimum !== undefined &&
    validation.maximum !== undefined &&
    validation.minimum > validation.maximum
  ) {
    issues.push(issue("invalid_range", "minimum cannot exceed maximum.", path));
  }
  if (validation.step !== undefined && validation.step <= 0) {
    issues.push(issue("invalid_step", "step must be greater than zero.", `${path}.step`));
  }
  if (
    validation.minSelections !== undefined &&
    (!Number.isInteger(validation.minSelections) || validation.minSelections < 0)
  ) {
    issues.push(
      issue(
        "invalid_limit",
        "minSelections must be a non-negative integer.",
        `${path}.minSelections`
      )
    );
  }
  if (
    validation.maxSelections !== undefined &&
    (!Number.isInteger(validation.maxSelections) || validation.maxSelections < 1)
  ) {
    issues.push(
      issue(
        "invalid_limit",
        "maxSelections must be a positive integer.",
        `${path}.maxSelections`
      )
    );
  }
  if (
    validation.minSelections !== undefined &&
    validation.maxSelections !== undefined &&
    validation.minSelections > validation.maxSelections
  ) {
    issues.push(issue("invalid_range", "minSelections cannot exceed maxSelections.", path));
  }

  const stringField = ["short_text", "long_text", "email"].includes(field.type);
  const numberField = field.type === "number";
  const multiField = field.type === "multi_choice";

  if (!stringField && (validation.minLength !== undefined || validation.maxLength !== undefined)) {
    issues.push(
      issue(
        "inapplicable_validation",
        "minLength and maxLength apply only to text and email fields.",
        path
      )
    );
  }
  if (
    !numberField &&
    (validation.minimum !== undefined ||
      validation.maximum !== undefined ||
      validation.step !== undefined ||
      validation.integer !== undefined)
  ) {
    issues.push(
      issue(
        "inapplicable_validation",
        "minimum, maximum, step, and integer apply only to number fields.",
        path
      )
    );
  }
  if (
    !multiField &&
    (validation.minSelections !== undefined || validation.maxSelections !== undefined)
  ) {
    issues.push(
      issue(
        "inapplicable_validation",
        "minSelections and maxSelections apply only to multi-choice fields.",
        path
      )
    );
  }
}

function conditionRequiresValue(condition: VisibilityCondition): boolean {
  return !["is_set", "is_not_set"].includes(condition.operator);
}

function validateCondition(
  field: FormField,
  fieldIndex: number,
  priorFields: Map<string, FormField>,
  issues: FormIssue[]
): void {
  const condition = field.visibleWhen;
  if (!condition) return;
  const path = `fields[${fieldIndex}].visibleWhen`;
  const referencedField = priorFields.get(condition.fieldId);
  if (!referencedField) {
    issues.push(
      issue(
        "invalid_condition_reference",
        "visibleWhen must reference a field declared earlier in the form.",
        `${path}.fieldId`
      )
    );
    return;
  }

  if (conditionRequiresValue(condition) && condition.value === undefined) {
    issues.push(
      issue(
        "missing_condition_value",
        `${condition.operator} requires a value.`,
        `${path}.value`
      )
    );
  }
  if (!conditionRequiresValue(condition) && condition.value !== undefined) {
    issues.push(
      issue(
        "unused_condition_value",
        `${condition.operator} does not use a value.`,
        `${path}.value`,
        "warning"
      )
    );
  }
  if (
    ["includes", "not_includes"].includes(condition.operator) &&
    referencedField.type !== "multi_choice"
  ) {
    issues.push(
      issue(
        "invalid_condition_operator",
        `${condition.operator} requires a multi-choice source field.`,
        `${path}.operator`
      )
    );
  }

  if (!conditionRequiresValue(condition) || condition.value === undefined) return;
  if (condition.value === null) {
    issues.push(
      issue(
        "invalid_condition_value",
        "Use is_set or is_not_set instead of comparing a field to null.",
        `${path}.value`
      )
    );
    return;
  }

  if (["includes", "not_includes"].includes(condition.operator)) {
    if (typeof condition.value !== "string") {
      issues.push(
        issue(
          "invalid_condition_value",
          `${condition.operator} requires one option value as a string.`,
          `${path}.value`
        )
      );
      return;
    }
    const option = referencedField.options?.find(
      (candidate) => candidate.value === condition.value
    );
    if (!option) {
      issues.push(
        issue(
          "unknown_condition_option",
          "The condition references an option that does not exist on the source field.",
          `${path}.value`
        )
      );
    } else if (option.disabled) {
      issues.push(
        issue(
          "disabled_condition_option",
          "The condition references a disabled option and can never be satisfied by user input.",
          `${path}.value`
        )
      );
    }
    return;
  }

  if (!valueMatchesFieldType(condition.value, referencedField)) {
    issues.push(
      issue(
        "invalid_condition_value",
        `The condition value does not match source field type ${referencedField.type}.`,
        `${path}.value`
      )
    );
    return;
  }
  issues.push(
    ...validateSingleAnswer(referencedField, condition.value, `${path}.value`).map(
      (item) => ({
        ...item,
        code: `invalid_condition_${item.code}`
      })
    )
  );
}

export function validateFormSpec(rawSpec: FormSpec): FormSpecValidation {
  const issues: FormIssue[] = [];
  let serialized = "";
  try {
    serialized = JSON.stringify(rawSpec);
  } catch {
    issues.push(issue("not_serializable", "The form must be JSON serializable.", "$"));
    return { valid: false, issues };
  }

  if (utf8ByteLength(serialized) > FORM_LIMITS.maxPayloadBytes) {
    issues.push(
      issue(
        "payload_too_large",
        `The form specification exceeds ${FORM_LIMITS.maxPayloadBytes} bytes.`,
        "$"
      )
    );
  }

  const spec = normalizeFormSpec(rawSpec);
  if (rawSpec.schemaVersion !== FORM_SCHEMA_VERSION) {
    issues.push(
      issue(
        "unsupported_schema_version",
        `Only FormSpec ${FORM_SCHEMA_VERSION} is supported.`,
        "schemaVersion"
      )
    );
  }
  if (!ID_PATTERN.test(spec.formId)) {
    issues.push(
      issue(
        "invalid_id",
        "formId must start with a letter and contain only letters, numbers, periods, underscores, or hyphens (maximum 64 characters).",
        "formId"
      )
    );
  }
  if (!Number.isInteger(spec.version) || spec.version < 1 || spec.version > 999_999) {
    issues.push(
      issue("invalid_version", "version must be an integer from 1 through 999999.", "version")
    );
  }
  validateText(
    spec.title,
    "title",
    "Form title",
    FORM_LIMITS.maxTitleLength,
    issues,
    true
  );
  validateText(
    spec.description,
    "description",
    "Form description",
    FORM_LIMITS.maxDescriptionLength,
    issues
  );
  validateText(
    spec.submitLabel,
    "submitLabel",
    "Submit label",
    80,
    issues,
    true
  );
  validateText(
    spec.cancelLabel,
    "cancelLabel",
    "Cancel label",
    80,
    issues,
    true
  );

  if (!Array.isArray(spec.fields) || spec.fields.length === 0) {
    issues.push(issue("missing_fields", "At least one field is required.", "fields"));
  } else if (spec.fields.length > FORM_LIMITS.maxFields) {
    issues.push(
      issue(
        "too_many_fields",
        `A form can contain at most ${FORM_LIMITS.maxFields} fields.`,
        "fields"
      )
    );
  }

  const seenIds = new Set<string>();
  const priorFields = new Map<string, FormField>();
  spec.fields.forEach((field, fieldIndex) => {
    const base = `fields[${fieldIndex}]`;
    if (!ID_PATTERN.test(field.id)) {
      issues.push(
        issue(
          "invalid_id",
          "Field IDs must start with a letter and contain only letters, numbers, periods, underscores, or hyphens (maximum 64 characters).",
          `${base}.id`
        )
      );
    }
    if (seenIds.has(field.id)) {
      issues.push(issue("duplicate_id", `Duplicate field ID: ${field.id}.`, `${base}.id`));
    }
    seenIds.add(field.id);

    validateText(
      field.label,
      `${base}.label`,
      "Field label",
      FORM_LIMITS.maxLabelLength,
      issues,
      true
    );
    validateText(
      field.helpText,
      `${base}.helpText`,
      "Help text",
      FORM_LIMITS.maxHelpTextLength,
      issues
    );
    validateText(
      field.placeholder,
      `${base}.placeholder`,
      "Placeholder",
      FORM_LIMITS.maxPlaceholderLength,
      issues
    );

    const sensitiveText = [field.id, field.label, field.helpText, field.placeholder]
      .filter(Boolean)
      .join(" ");
    if (SENSITIVE_FIELD_PATTERN.test(sensitiveText)) {
      issues.push(
        issue(
          "sensitive_field_forbidden",
          "Form Relay must not collect credentials, payment-card data, protected health information, government identifiers, regulated sensitive data, or raw location fields.",
          base
        )
      );
    }

    const choiceField = ["single_choice", "multi_choice"].includes(field.type);
    if (choiceField) {
      if (!field.options?.length) {
        issues.push(issue("missing_options", "Choice fields require options.", `${base}.options`));
      } else {
        if (field.options.length > FORM_LIMITS.maxOptionsPerField) {
          issues.push(
            issue(
              "too_many_options",
              `A field can contain at most ${FORM_LIMITS.maxOptionsPerField} options.`,
              `${base}.options`
            )
          );
        }
        const optionValues = new Set<string>();
        field.options.forEach((option, optionIndex) => {
          validateOption(option, fieldIndex, optionIndex, issues);
          if (optionValues.has(option.value)) {
            issues.push(
              issue(
                "duplicate_option",
                `Duplicate option value: ${option.value}.`,
                `${base}.options[${optionIndex}].value`
              )
            );
          }
          optionValues.add(option.value);
        });
        const enabledOptionCount = field.options.filter((option) => !option.disabled).length;
        if (enabledOptionCount === 0) {
          issues.push(
            issue(
              "no_enabled_options",
              "Choice fields must contain at least one enabled option.",
              `${base}.options`
            )
          );
        }
        if (
          field.type === "multi_choice" &&
          field.validation?.minSelections !== undefined &&
          field.validation.minSelections > enabledOptionCount
        ) {
          issues.push(
            issue(
              "unreachable_minimum",
              `minSelections cannot exceed the ${enabledOptionCount} enabled options.`,
              `${base}.validation.minSelections`
            )
          );
        }
        if (
          field.type === "multi_choice" &&
          field.validation?.maxSelections !== undefined &&
          field.validation.maxSelections > enabledOptionCount
        ) {
          issues.push(
            issue(
              "ineffective_maximum",
              `maxSelections exceeds the ${enabledOptionCount} enabled options and has no additional effect.`,
              `${base}.validation.maxSelections`,
              "warning"
            )
          );
        }
      }
    } else if (field.options !== undefined) {
      issues.push(
        issue(
          "inapplicable_options",
          "Only single-choice and multi-choice fields can define options.",
          `${base}.options`
        )
      );
    }

    if (field.defaultValue !== undefined) {
      if (field.defaultValue === null) {
        issues.push(
          issue(
            "invalid_default",
            "defaultValue cannot be null; omit it when no default is intended.",
            `${base}.defaultValue`
          )
        );
      } else if (!valueMatchesFieldType(field.defaultValue, field)) {
        issues.push(
          issue(
            "invalid_default",
            `The default value does not match field type ${field.type}.`,
            `${base}.defaultValue`
          )
        );
      } else {
        issues.push(
          ...validateSingleAnswer(field, field.defaultValue, `${base}.defaultValue`).map(
            (item) => ({ ...item, code: `invalid_default_${item.code}` })
          )
        );
        if (field.required && !isSet(field.defaultValue)) {
          issues.push(
            issue(
              "invalid_default_required",
              "A required field cannot use an empty default value.",
              `${base}.defaultValue`
            )
          );
        }
      }
    }
    if (field.disabled && field.required && !isSet(field.defaultValue)) {
      issues.push(
        issue(
          "unanswerable_required_field",
          "A disabled required field must provide a default value.",
          base
        )
      );
    }

    validateFieldValidation(field, fieldIndex, issues);
    validateCondition(field, fieldIndex, priorFields, issues);
    priorFields.set(field.id, field);
  });

  const mode = spec.presentation?.mode ?? "single_page";
  if (mode === "stepper" && !spec.pages?.length) {
    issues.push(
      issue("missing_pages", "Stepper presentation requires at least one page.", "pages")
    );
  }
  if (spec.pages) {
    if (spec.pages.length > FORM_LIMITS.maxPages) {
      issues.push(
        issue(
          "too_many_pages",
          `A form can contain at most ${FORM_LIMITS.maxPages} pages.`,
          "pages"
        )
      );
    }
    const pageIds = new Set<string>();
    const assignments = new Map<string, number>();
    spec.pages.forEach((page, pageIndex) => {
      const base = `pages[${pageIndex}]`;
      if (!ID_PATTERN.test(page.id)) {
        issues.push(issue("invalid_id", "Page ID is invalid.", `${base}.id`));
      }
      if (pageIds.has(page.id)) {
        issues.push(issue("duplicate_id", `Duplicate page ID: ${page.id}.`, `${base}.id`));
      }
      pageIds.add(page.id);
      validateText(
        page.title,
        `${base}.title`,
        "Page title",
        FORM_LIMITS.maxTitleLength,
        issues,
        true
      );
      validateText(
        page.description,
        `${base}.description`,
        "Page description",
        FORM_LIMITS.maxDescriptionLength,
        issues
      );
      if (!page.fieldIds.length) {
        issues.push(issue("empty_page", "Each page must contain at least one field.", `${base}.fieldIds`));
      }
      page.fieldIds.forEach((fieldId, fieldPosition) => {
        if (!seenIds.has(fieldId)) {
          issues.push(
            issue(
              "unknown_field",
              `Page references unknown field: ${fieldId}.`,
              `${base}.fieldIds[${fieldPosition}]`
            )
          );
        }
        assignments.set(fieldId, (assignments.get(fieldId) ?? 0) + 1);
      });
    });
    for (const field of spec.fields) {
      const count = assignments.get(field.id) ?? 0;
      if (count !== 1) {
        issues.push(
          issue(
            "invalid_page_assignment",
            `Field ${field.id} must appear on exactly one page; found ${count}.`,
            "pages"
          )
        );
      }
    }
  }

  return {
    valid: issues.every((item) => item.severity !== "error"),
    issues,
    ...(issues.every((item) => item.severity !== "error") ? { spec } : {})
  };
}

function isSet(value: FormAnswer | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function answerEquals(left: FormAnswer | undefined, right: FormAnswer | undefined): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((value, index) => value === right[index]);
  }
  return left === right;
}

function conditionMatches(
  condition: VisibilityCondition,
  answers: FormAnswers,
  visibleIds: Set<string>
): boolean {
  const sourceVisible = visibleIds.has(condition.fieldId);
  const source = sourceVisible ? answers[condition.fieldId] : undefined;
  switch (condition.operator) {
    case "equals":
      return answerEquals(source, condition.value);
    case "not_equals":
      return !answerEquals(source, condition.value);
    case "includes":
      return Array.isArray(source) && typeof condition.value === "string"
        ? source.includes(condition.value)
        : false;
    case "not_includes":
      return Array.isArray(source) && typeof condition.value === "string"
        ? !source.includes(condition.value)
        : true;
    case "is_set":
      return isSet(source);
    case "is_not_set":
      return !isSet(source);
  }
}

export function computeVisibility(spec: FormSpec, answers: FormAnswers): Map<string, boolean> {
  const visibility = new Map<string, boolean>();
  const visibleIds = new Set<string>();
  for (const field of spec.fields) {
    const visible = field.visibleWhen
      ? conditionMatches(field.visibleWhen, answers, visibleIds)
      : true;
    visibility.set(field.id, visible);
    if (visible) visibleIds.add(field.id);
  }
  return visibility;
}

export function sanitizeAnswers(spec: FormSpec, answers: FormAnswers): FormAnswers {
  const visibility = computeVisibility(spec, answers);
  const sanitized: FormAnswers = {};
  for (const field of spec.fields) {
    if (!visibility.get(field.id)) continue;
    const value = answers[field.id];
    if (value !== undefined) {
      sanitized[field.id] = Array.isArray(value) ? [...value] : value;
    }
  }
  return sanitized;
}

function validateDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function validateSingleAnswer(field: FormField, value: FormAnswer, path: string): FormIssue[] {
  const issues: FormIssue[] = [];
  const validation = field.validation;

  switch (field.type) {
    case "short_text":
    case "long_text":
    case "email": {
      if (typeof value !== "string") {
        issues.push(issue("wrong_type", "Expected a string answer.", path));
        break;
      }
      const length = value.length;
      if (length > FORM_LIMITS.maxStringAnswerLength) {
        issues.push(
          issue(
            "answer_too_long",
            `Answer exceeds ${FORM_LIMITS.maxStringAnswerLength} characters.`,
            path
          )
        );
      }
      if (validation?.minLength !== undefined && length < validation.minLength) {
        issues.push(
          issue("too_short", `Answer must be at least ${validation.minLength} characters.`, path)
        );
      }
      if (validation?.maxLength !== undefined && length > validation.maxLength) {
        issues.push(
          issue("too_long", `Answer must be at most ${validation.maxLength} characters.`, path)
        );
      }
      if (field.type === "email" && value.trim() && !EMAIL_PATTERN.test(value)) {
        issues.push(issue("invalid_email", "Enter a valid email address.", path));
      }
      break;
    }
    case "date":
      if (typeof value !== "string" || !validateDate(value)) {
        issues.push(issue("invalid_date", "Enter a valid date in YYYY-MM-DD format.", path));
      }
      break;
    case "boolean":
      if (typeof value !== "boolean") {
        issues.push(issue("wrong_type", "Expected true or false.", path));
      }
      break;
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        issues.push(issue("wrong_type", "Expected a finite number.", path));
        break;
      }
      if (validation?.integer && !Number.isInteger(value)) {
        issues.push(issue("not_integer", "Enter a whole number.", path));
      }
      if (validation?.minimum !== undefined && value < validation.minimum) {
        issues.push(issue("below_minimum", `Value must be at least ${validation.minimum}.`, path));
      }
      if (validation?.maximum !== undefined && value > validation.maximum) {
        issues.push(issue("above_maximum", `Value must be at most ${validation.maximum}.`, path));
      }
      if (validation?.step !== undefined) {
        const origin = validation.minimum ?? 0;
        const quotient = (value - origin) / validation.step;
        if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
          issues.push(issue("invalid_step", `Value must use increments of ${validation.step}.`, path));
        }
      }
      break;
    }
    case "single_choice": {
      if (typeof value !== "string") {
        issues.push(issue("wrong_type", "Expected one option value.", path));
        break;
      }
      const option = field.options?.find((candidate) => candidate.value === value);
      if (!option) {
        issues.push(issue("unknown_option", "Selected option does not exist.", path));
      } else if (option.disabled) {
        issues.push(issue("disabled_option", "Selected option is disabled.", path));
      }
      break;
    }
    case "multi_choice": {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
        issues.push(issue("wrong_type", "Expected an array of option values.", path));
        break;
      }
      if (new Set(value).size !== value.length) {
        issues.push(issue("duplicate_selection", "Selections must be unique.", path));
      }
      const optionMap = new Map(field.options?.map((option) => [option.value, option]) ?? []);
      for (const selected of value) {
        const option = optionMap.get(selected);
        if (!option) {
          issues.push(issue("unknown_option", `Unknown selection: ${selected}.`, path));
        } else if (option.disabled) {
          issues.push(issue("disabled_option", `Disabled selection: ${selected}.`, path));
        }
      }
      if (
        validation?.minSelections !== undefined &&
        value.length < validation.minSelections
      ) {
        issues.push(
          issue(
            "too_few_selections",
            `Select at least ${validation.minSelections} options.`,
            path
          )
        );
      }
      if (
        validation?.maxSelections !== undefined &&
        value.length > validation.maxSelections
      ) {
        issues.push(
          issue(
            "too_many_selections",
            `Select at most ${validation.maxSelections} options.`,
            path
          )
        );
      }
      break;
    }
  }
  return issues;
}

export function validateAnswers(spec: FormSpec, rawAnswers: unknown): AnswerValidation {
  const issues: FormIssue[] = [];
  if (!isPlainObject(rawAnswers)) {
    return {
      valid: false,
      issues: [issue("wrong_type", "answers must be an object.", "answers")],
      answers: {},
      visibleFieldIds: []
    };
  }

  let serializedAnswers = "";
  try {
    serializedAnswers = JSON.stringify(rawAnswers);
  } catch {
    return {
      valid: false,
      issues: [issue("not_serializable", "answers must be JSON serializable.", "answers")],
      answers: {},
      visibleFieldIds: []
    };
  }
  if (utf8ByteLength(serializedAnswers) > FORM_LIMITS.maxPayloadBytes) {
    return {
      valid: false,
      issues: [
        issue(
          "payload_too_large",
          `The answer payload exceeds ${FORM_LIMITS.maxPayloadBytes} bytes.`,
          "answers"
        )
      ],
      answers: {},
      visibleFieldIds: []
    };
  }

  const answers = rawAnswers as FormAnswers;
  const knownIds = new Set(spec.fields.map((field) => field.id));
  for (const key of Object.keys(answers)) {
    if (!knownIds.has(key)) {
      issues.push(issue("unknown_field", `Unknown answer field: ${key}.`, `answers.${key}`));
    }
  }

  const visibility = computeVisibility(spec, answers);
  const visibleFieldIds: string[] = [];
  for (const field of spec.fields) {
    if (!visibility.get(field.id)) continue;
    visibleFieldIds.push(field.id);
    const value = answers[field.id];
    if (!isSet(value)) {
      if (field.required) {
        issues.push(
          issue("required", `${field.label} is required.`, `answers.${field.id}`)
        );
      }
      continue;
    }
    issues.push(...validateSingleAnswer(field, value as FormAnswer, `answers.${field.id}`));
  }

  const sanitized = sanitizeAnswers(spec, answers);
  return {
    valid: issues.every((item) => item.severity !== "error"),
    issues,
    answers: sanitized,
    visibleFieldIds
  };
}

function optionLabel(field: FormField, value: string): string {
  return field.options?.find((option) => option.value === value)?.label ?? value;
}

function displayValue(field: FormField, value: FormAnswer): string | string[] {
  if (value === null) return "Not answered";
  if (Array.isArray(value)) return value.map((item) => optionLabel(field, item));
  if (field.type === "single_choice" && typeof value === "string") {
    return optionLabel(field, value);
  }
  if (typeof value === "boolean") return value ? "True" : "False";
  return String(value);
}

export function buildDisplayAnswers(spec: FormSpec, answers: FormAnswers): DisplayAnswer[] {
  const visibility = computeVisibility(spec, answers);
  return spec.fields
    .filter((field) => visibility.get(field.id) && answers[field.id] !== undefined)
    .map((field) => {
      const value = answers[field.id] ?? null;
      return {
        fieldId: field.id,
        label: field.label,
        value: Array.isArray(value) ? [...value] : value,
        displayValue: displayValue(field, value)
      };
    });
}

export function summarizeResponse(
  spec: FormSpec,
  status: FormResponse["status"],
  displayAnswers: DisplayAnswer[]
): string {
  if (status !== "submitted") {
    return `Form “${spec.title}” was ${status}.`;
  }
  const lines = displayAnswers.map((answer) => {
    const rendered = Array.isArray(answer.displayValue)
      ? answer.displayValue.join(", ")
      : answer.displayValue;
    return `- ${answer.label}: ${rendered}`;
  });
  const summary = [`Form “${spec.title}” was submitted.`, ...lines].join("\n");
  return summary.length <= 3_000 ? summary : `${summary.slice(0, 2_900)}\n[Summary truncated]`;
}

export function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
}

export function checkNativeCompatibility(spec: FormSpec): NativeCompatibility {
  const issues: FormIssue[] = [];
  for (const [index, field] of spec.fields.entries()) {
    if (field.disabled) {
      issues.push(
        issue(
          "native_disabled_unsupported",
          "Native MCP elicitation cannot guarantee a read-only disabled field.",
          `fields[${index}].disabled`
        )
      );
    }
    if (field.visibleWhen) {
      issues.push(
        issue(
          "native_conditions_unsupported",
          "Native MCP elicitation cannot preserve Form Relay conditional visibility.",
          `fields[${index}].visibleWhen`
        )
      );
    }
    if (field.type === "number" && field.validation?.step !== undefined) {
      issues.push(
        issue(
          "native_step_not_preserved",
          "Native MCP elicitation may not preserve Form Relay number-step validation; the server will still validate the submitted value.",
          `fields[${index}].validation.step`,
          "warning"
        )
      );
    }
  }
  if (spec.presentation?.reviewBeforeSubmit) {
    issues.push(
      issue(
        "native_review_unsupported",
        "Native MCP elicitation does not guarantee a separate review step.",
        "presentation.reviewBeforeSubmit",
        "warning"
      )
    );
  }
  if (spec.pages?.length) {
    issues.push(
      issue(
        "native_pages_flattened",
        "Native MCP elicitation may flatten pages into one host-controlled form.",
        "pages",
        "warning"
      )
    );
  }
  if (spec.presentation?.persistDraft) {
    issues.push(
      issue(
        "native_draft_not_preserved",
        "Native MCP elicitation does not guarantee Form Relay draft persistence.",
        "presentation.persistDraft",
        "warning"
      )
    );
  }
  return {
    compatible: issues.every((item) => item.severity !== "error"),
    issues
  };
}

function toNativeField(field: FormField): NativePrimitiveSchema {
  const description = field.helpText;
  const validation = field.validation;
  switch (field.type) {
    case "short_text":
    case "long_text":
    case "email":
    case "date":
      return {
        type: "string",
        title: field.label,
        ...(description ? { description } : {}),
        ...(field.type === "email" ? { format: "email" as const } : {}),
        ...(field.type === "date" ? { format: "date" as const } : {}),
        ...(validation?.minLength !== undefined
          ? { minLength: validation.minLength }
          : {}),
        ...(validation?.maxLength !== undefined
          ? { maxLength: validation.maxLength }
          : {}),
        ...(typeof field.defaultValue === "string"
          ? { default: field.defaultValue }
          : {})
      };
    case "boolean":
      return {
        type: "boolean",
        title: field.label,
        ...(description ? { description } : {}),
        ...(typeof field.defaultValue === "boolean"
          ? { default: field.defaultValue }
          : {})
      };
    case "number":
      return {
        type: validation?.integer ? "integer" : "number",
        title: field.label,
        ...(description ? { description } : {}),
        ...(validation?.minimum !== undefined ? { minimum: validation.minimum } : {}),
        ...(validation?.maximum !== undefined ? { maximum: validation.maximum } : {}),
        ...(typeof field.defaultValue === "number"
          ? { default: field.defaultValue }
          : {})
      };
    case "single_choice":
      return {
        type: "string",
        title: field.label,
        ...(description ? { description } : {}),
        oneOf: (field.options ?? [])
          .filter((option) => !option.disabled)
          .map((option) => ({ const: option.value, title: option.label })),
        ...(typeof field.defaultValue === "string"
          ? { default: field.defaultValue }
          : {})
      };
    case "multi_choice":
      return {
        type: "array",
        title: field.label,
        ...(description ? { description } : {}),
        items: {
          anyOf: (field.options ?? [])
            .filter((option) => !option.disabled)
            .map((option) => ({ const: option.value, title: option.label }))
        },
        uniqueItems: true,
        ...(validation?.minSelections !== undefined
          ? { minItems: validation.minSelections }
          : {}),
        ...(validation?.maxSelections !== undefined
          ? { maxItems: validation.maxSelections }
          : {}),
        ...(Array.isArray(field.defaultValue)
          ? { default: [...field.defaultValue] }
          : {})
      };
  }
}

export function toNativeRequestedSchema(spec: FormSpec): NativeRequestedSchema {
  const compatibility = checkNativeCompatibility(spec);
  if (!compatibility.compatible) {
    const messages = compatibility.issues
      .filter((item) => item.severity === "error")
      .map((item) => item.message)
      .join(" ");
    throw new Error(messages || "Form is not compatible with native elicitation.");
  }
  const properties: Record<string, NativePrimitiveSchema> = {};
  const required: string[] = [];
  for (const field of spec.fields) {
    properties[field.id] = toNativeField(field);
    if (field.required) required.push(field.id);
  }
  return {
    type: "object",
    properties,
    ...(required.length ? { required } : {})
  };
}
