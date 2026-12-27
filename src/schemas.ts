import { z } from "zod";
import { FORM_LIMITS } from "./domain/core.ts";
import { FORM_SCHEMA_VERSION } from "./domain/types.ts";

export const FormAnswerSchema = z.union([
  z.string().max(FORM_LIMITS.maxStringAnswerLength),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(FORM_LIMITS.maxOptionValueLength)).max(FORM_LIMITS.maxOptionsPerField),
  z.null()
]);

export const ChoiceOptionSchema = z
  .object({
    value: z.string().min(1).max(FORM_LIMITS.maxOptionValueLength),
    label: z.string().min(1).max(FORM_LIMITS.maxOptionLabelLength),
    description: z.string().max(FORM_LIMITS.maxHelpTextLength).optional(),
    disabled: z.boolean().optional()
  })
  .strict();

export const VisibilityConditionSchema = z
  .object({
    fieldId: z.string().min(1).max(64),
    operator: z.enum([
      "equals",
      "not_equals",
      "includes",
      "not_includes",
      "is_set",
      "is_not_set"
    ]),
    value: FormAnswerSchema.optional()
  })
  .strict();

export const FieldValidationSchema = z
  .object({
    minLength: z.number().int().min(0).optional(),
    maxLength: z.number().int().positive().optional(),
    minimum: z.number().finite().optional(),
    maximum: z.number().finite().optional(),
    step: z.number().positive().finite().optional(),
    integer: z.boolean().optional(),
    minSelections: z.number().int().min(0).optional(),
    maxSelections: z.number().int().positive().optional()
  })
  .strict();

export const FormFieldSchema = z
  .object({
    id: z.string().min(1).max(64),
    type: z.enum([
      "short_text",
      "long_text",
      "email",
      "boolean",
      "single_choice",
      "multi_choice",
      "number",
      "date"
    ]),
    label: z.string().min(1).max(FORM_LIMITS.maxLabelLength),
    helpText: z.string().max(FORM_LIMITS.maxHelpTextLength).optional(),
    required: z.boolean().optional(),
    disabled: z.boolean().optional(),
    defaultValue: FormAnswerSchema.optional(),
    placeholder: z.string().max(FORM_LIMITS.maxPlaceholderLength).optional(),
    options: z.array(ChoiceOptionSchema).max(FORM_LIMITS.maxOptionsPerField).optional(),
    validation: FieldValidationSchema.optional(),
    visibleWhen: VisibilityConditionSchema.optional()
  })
  .strict();

export const FormPageSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(FORM_LIMITS.maxTitleLength),
    description: z.string().max(FORM_LIMITS.maxDescriptionLength).optional(),
    fieldIds: z.array(z.string().min(1).max(64)).min(1).max(FORM_LIMITS.maxFields)
  })
  .strict();

export const FormPresentationSchema = z
  .object({
    mode: z.enum(["single_page", "stepper"]).optional(),
    density: z.enum(["comfortable", "compact"]).optional(),
    showProgress: z.boolean().optional(),
    reviewBeforeSubmit: z.boolean().optional(),
    persistDraft: z.boolean().optional()
  })
  .strict();

export const FormSpecSchema = z
  .object({
    schemaVersion: z.literal(FORM_SCHEMA_VERSION),
    formId: z.string().min(1).max(64),
    version: z.number().int().positive().max(999_999),
    title: z.string().min(1).max(FORM_LIMITS.maxTitleLength),
    description: z.string().max(FORM_LIMITS.maxDescriptionLength).optional(),
    submitLabel: z.string().max(80).optional(),
    cancelLabel: z.string().max(80).optional(),
    fields: z.array(FormFieldSchema).min(1).max(FORM_LIMITS.maxFields),
    pages: z.array(FormPageSchema).min(1).max(FORM_LIMITS.maxPages).optional(),
    presentation: FormPresentationSchema.optional()
  })
  .strict();

export const FormAnswersSchema = z.record(z.string().max(64), FormAnswerSchema);

export const DisplayAnswerSchema = z
  .object({
    fieldId: z.string(),
    label: z.string(),
    value: FormAnswerSchema,
    displayValue: z.union([z.string(), z.array(z.string())])
  })
  .strict();

export const FormResponseSchema = z
  .object({
    schemaVersion: z.literal(FORM_SCHEMA_VERSION),
    responseId: z.string().uuid(),
    sessionId: z.string().uuid(),
    formId: z.string(),
    formVersion: z.number().int(),
    specDigest: z.string(),
    status: z.enum(["submitted", "cancelled", "declined"]),
    source: z.enum(["widget", "elicitation"]),
    answers: FormAnswersSchema,
    displayAnswers: z.array(DisplayAnswerSchema),
    summary: z.string(),
    submittedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    idempotencyKey: z.string(),
    answerDigest: z.string()
  })
  .strict();

/** Full hidden widget hydration payload. */
export const FormRenderPayloadSchema = z
  .object({
    kind: z.literal("form_render"),
    sessionId: z.string().uuid(),
    specDigest: z.string(),
    expiresAt: z.string().datetime(),
    form: FormSpecSchema
  })
  .strict();

/** Concise model-visible result from render_form. */
export const FormRenderResultSchema = z
  .object({
    kind: z.literal("form_render"),
    formId: z.string(),
    formVersion: z.number().int(),
    title: z.string(),
    fieldCount: z.number().int().nonnegative()
  })
  .strict();

export const FormCompletionReceiptSchema = z
  .object({
    responseId: z.string().uuid(),
    formId: z.string(),
    formVersion: z.number().int(),
    status: z.enum(["submitted", "cancelled", "declined"]),
    summary: z.string()
  })
  .strict();

export const FormCompletionPayloadSchema = z
  .object({
    kind: z.literal("form_completion"),
    response: FormCompletionReceiptSchema
  })
  .strict();

export const PublicFormResponseSchema = z
  .object({
    schemaVersion: z.literal(FORM_SCHEMA_VERSION),
    responseId: z.string().uuid(),
    formId: z.string(),
    formVersion: z.number().int(),
    status: z.enum(["submitted", "cancelled", "declined"]),
    source: z.enum(["widget", "elicitation"]),
    answers: FormAnswersSchema,
    displayAnswers: z.array(DisplayAnswerSchema),
    summary: z.string()
  })
  .strict();

export const FormResponsePayloadSchema = z
  .object({
    kind: z.literal("form_response"),
    response: PublicFormResponseSchema
  })
  .strict();

export const FormDeletionReceiptSchema = z
  .object({
    responseId: z.string().uuid(),
    status: z.literal("deleted")
  })
  .strict();

export const FormDeletionPayloadSchema = z
  .object({
    kind: z.literal("form_deletion"),
    response: FormDeletionReceiptSchema
  })
  .strict();
