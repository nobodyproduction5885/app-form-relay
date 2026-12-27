import { validateFormSpec } from "../domain/core.ts";
import type {
  ChoiceOption,
  FormAnswer,
  FormAnswers,
  FormField,
  FormFieldType,
  FormResponse,
  FormSpec
} from "../domain/types.ts";

/**
 * Application-owned compatibility DTOs for Stage A conformance only.
 *
 * These interfaces deliberately do not claim authority over the unpublished
 * shared package. The exact tarball remains the runtime validation authority in
 * scripts/form-contracts-conformance.mjs.
 */

export type SharedFormAnswerCompatibilityDto =
  | string
  | number
  | boolean
  | readonly string[]
  | null;

export type SharedFormControlTypeCompatibilityDto = FormFieldType | "ranking";

export interface SharedFormOptionCompatibilityDto {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface SharedFormVisibilityCompatibilityDto {
  controlId: string;
  operator: "equals" | "not_equals" | "includes" | "not_includes" | "is_set" | "is_not_set";
  value?: SharedFormAnswerCompatibilityDto;
}

export interface SharedFormControlCompatibilityDto {
  id: string;
  type: SharedFormControlTypeCompatibilityDto;
  label: string;
  helpText?: string;
  required?: boolean;
  disabled?: boolean;
  defaultValue?: SharedFormAnswerCompatibilityDto;
  placeholder?: string;
  options?: SharedFormOptionCompatibilityDto[];
  validation?: {
    minLength?: number;
    maxLength?: number;
    minimum?: number;
    maximum?: number;
    step?: number;
    integer?: boolean;
    minSelections?: number;
    maxSelections?: number;
  };
  visibleWhen?: SharedFormVisibilityCompatibilityDto;
}

export interface SharedFormSectionCompatibilityDto {
  id: string;
  title: string;
  description?: string;
  controlIds: string[];
}

export type SharedFormOriginKindCompatibilityDto =
  | "chatgpt"
  | "codex"
  | "desktop"
  | "browser_extension"
  | "api"
  | "other";

export interface SharedFormOriginCompatibilityDto {
  kind: SharedFormOriginKindCompatibilityDto;
  name?: string;
  version?: string;
}

export interface SharedFormRequestCompatibilityDto {
  origin: SharedFormOriginCompatibilityDto;
  correlationId?: string;
  requestId?: string;
  createdAt?: string;
  expiresAt?: string;
  nonce?: string;
}

export interface SharedFormSpecCompatibilityDto {
  schemaVersion: "nobodyworld.form-spec/1.0";
  formId: string;
  version: number;
  title: string;
  description?: string;
  submitLabel?: string;
  cancelLabel?: string;
  controls: SharedFormControlCompatibilityDto[];
  sections?: SharedFormSectionCompatibilityDto[];
  presentation?: {
    mode?: "single_page" | "stepper";
    density?: "comfortable" | "compact";
    showProgress?: boolean;
    reviewBeforeSubmit?: boolean;
    persistDraft?: boolean;
  };
  request?: SharedFormRequestCompatibilityDto;
}

export interface SharedFormResponseCompatibilityDto {
  schemaVersion: "nobodyworld.form-response/1.0";
  submissionId: string;
  formId: string;
  formVersion: number;
  specDigest: string;
  status: "submitted" | "cancelled" | "declined";
  answers: Record<string, SharedFormAnswerCompatibilityDto>;
  submittedAt: string;
  idempotencyKey: string;
  requestNonce?: string;
  provenance: {
    origin: SharedFormOriginCompatibilityDto;
    source: "widget" | "native";
    correlationId?: string;
    requestId?: string;
  };
}

export interface FormSpecCompatibilityContext {
  request?: SharedFormRequestCompatibilityDto;
}

export interface FormResponseCompatibilityContext {
  sharedSpecDigest: string;
  origin: SharedFormOriginCompatibilityDto;
  correlationId?: string;
  requestId?: string;
  requestNonce?: string;
}

export type FormContractCompatibilityIssueKind = "blocker" | "difference";

export interface FormContractCompatibilityIssue {
  kind: FormContractCompatibilityIssueKind;
  code: string;
  message: string;
  path: string;
}

export interface SharedFormSpecCandidateResult {
  compatible: boolean;
  candidate: SharedFormSpecCompatibilityDto;
  blockers: FormContractCompatibilityIssue[];
  differences: FormContractCompatibilityIssue[];
}

export interface FormRelaySpecCandidateResult {
  compatible: boolean;
  candidate?: FormSpec;
  requestContext?: SharedFormRequestCompatibilityDto;
  blockers: FormContractCompatibilityIssue[];
  differences: FormContractCompatibilityIssue[];
}

export interface SharedFormResponseCandidateResult {
  compatible: boolean;
  candidate: SharedFormResponseCompatibilityDto;
  blockers: FormContractCompatibilityIssue[];
  differences: FormContractCompatibilityIssue[];
}

const SHARED_ID_MAX_LENGTH = 64;
const SHARED_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function cloneAnswer(value: SharedFormAnswerCompatibilityDto): FormAnswer {
  if (Array.isArray(value)) return [...value];
  return value as string | number | boolean | null;
}

function cloneAnswers(answers: FormAnswers): Record<string, SharedFormAnswerCompatibilityDto> {
  return Object.fromEntries(
    Object.entries(answers).map(([key, value]) => [key, cloneAnswer(value)])
  );
}

function cloneOrigin(
  origin: SharedFormOriginCompatibilityDto
): SharedFormOriginCompatibilityDto {
  return { ...origin };
}

function cloneRequest(
  request: SharedFormRequestCompatibilityDto
): SharedFormRequestCompatibilityDto {
  return {
    ...request,
    origin: cloneOrigin(request.origin)
  };
}

function difference(
  code: string,
  message: string,
  path = "$contract"
): FormContractCompatibilityIssue {
  return { kind: "difference", code, message, path };
}

function blocker(code: string, message: string, path: string): FormContractCompatibilityIssue {
  return { kind: "blocker", code, message, path };
}

function contractDifferences(): FormContractCompatibilityIssue[] {
  return [
    difference(
      "dual_spec_digest",
      "Form Relay's existing specDigest remains application-owned; the shared digest is computed and carried separately during Stage A."
    ),
    difference(
      "form_relay_sensitive_policy_is_stricter",
      "Form Relay additionally rejects city, postal-code, and ZIP-code collection intent."
    ),
    difference(
      "answer_normalization_requires_stage_b_review",
      "The shared validator trims non-long-text strings and normalizes long-text line endings; Stage A does not change Form Relay answer normalization."
    )
  ];
}

function mapOptionToShared(option: ChoiceOption): SharedFormOptionCompatibilityDto {
  return {
    id: option.value,
    label: option.label,
    ...(option.description !== undefined ? { description: option.description } : {}),
    ...(option.disabled !== undefined ? { disabled: option.disabled } : {})
  };
}

function mapFieldToShared(field: FormField): SharedFormControlCompatibilityDto {
  return {
    id: field.id,
    type: field.type,
    label: field.label,
    ...(field.helpText !== undefined ? { helpText: field.helpText } : {}),
    ...(field.required !== undefined ? { required: field.required } : {}),
    ...(field.disabled !== undefined ? { disabled: field.disabled } : {}),
    ...(field.defaultValue !== undefined
      ? { defaultValue: cloneAnswer(field.defaultValue) }
      : {}),
    ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
    ...(field.options !== undefined
      ? { options: field.options.map(mapOptionToShared) }
      : {}),
    ...(field.validation !== undefined ? { validation: { ...field.validation } } : {}),
    ...(field.visibleWhen !== undefined
      ? {
          visibleWhen: {
            controlId: field.visibleWhen.fieldId,
            operator: field.visibleWhen.operator,
            ...(field.visibleWhen.value !== undefined
              ? { value: cloneAnswer(field.visibleWhen.value) }
              : {})
          }
        }
      : {})
  };
}

function findForwardBlockers(spec: FormSpec): FormContractCompatibilityIssue[] {
  const blockers: FormContractCompatibilityIssue[] = [];
  spec.fields.forEach((field, fieldIndex) => {
    field.options?.forEach((option, optionIndex) => {
      const path = `fields[${fieldIndex}].options[${optionIndex}].value`;
      if (option.value.length > SHARED_ID_MAX_LENGTH) {
        blockers.push(
          blocker(
            "option_value_exceeds_shared_id_limit",
            `Option value length ${option.value.length} exceeds the shared 64-character ID limit; the value was not truncated.`,
            path
          )
        );
      } else if (!SHARED_ID_PATTERN.test(option.value)) {
        blockers.push(
          blocker(
            "option_value_is_not_shared_id",
            "The Form Relay option value cannot be represented as a shared FormOptionV1 ID without changing it.",
            path
          )
        );
      }
    });
    if (field.disabled) {
      blockers.push(
        blocker(
          "disabled_field_semantics_require_stage_b",
          "The shared contract makes a disabled field's declared default authoritative, while current Form Relay answer handling does not; Stage A reports this instead of changing runtime behavior.",
          `fields[${fieldIndex}]`
        )
      );
    }
  });
  return blockers;
}

export function toSharedFormSpecCandidate(
  spec: FormSpec,
  context: FormSpecCompatibilityContext = {}
): SharedFormSpecCandidateResult {
  const candidate: SharedFormSpecCompatibilityDto = {
    schemaVersion: "nobodyworld.form-spec/1.0",
    formId: spec.formId,
    version: spec.version,
    title: spec.title,
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    ...(spec.submitLabel !== undefined ? { submitLabel: spec.submitLabel } : {}),
    ...(spec.cancelLabel !== undefined ? { cancelLabel: spec.cancelLabel } : {}),
    controls: spec.fields.map(mapFieldToShared),
    ...(spec.pages !== undefined
      ? {
          sections: spec.pages.map((page) => ({
            id: page.id,
            title: page.title,
            ...(page.description !== undefined ? { description: page.description } : {}),
            controlIds: [...page.fieldIds]
          }))
        }
      : {}),
    ...(spec.presentation !== undefined ? { presentation: { ...spec.presentation } } : {}),
    ...(context.request !== undefined ? { request: cloneRequest(context.request) } : {})
  };
  const blockers = findForwardBlockers(spec);
  return {
    compatible: blockers.length === 0,
    candidate,
    blockers,
    differences: contractDifferences()
  };
}

export function analyzeFormContractCompatibility(
  spec: FormSpec,
  context: FormSpecCompatibilityContext = {}
): SharedFormSpecCandidateResult {
  const result = toSharedFormSpecCandidate(spec, context);
  const validation = validateFormSpec(spec);
  const applicationBlockers = validation.issues
    .filter((issue) => issue.severity === "error")
    .map((issue) =>
      blocker(
        `form_relay_${issue.code}`,
        `The source is not a valid Form Relay FormSpec: ${issue.message}`,
        issue.path
      )
    );
  const blockers = [...applicationBlockers, ...result.blockers];
  return { ...result, compatible: blockers.length === 0, blockers };
}

function mapSharedControlToField(control: SharedFormControlCompatibilityDto): FormField {
  if (control.type === "ranking") {
    throw new TypeError("ranking controls do not have a Form Relay FormSpec 1.0 field type");
  }
  return {
    id: control.id,
    type: control.type,
    label: control.label,
    ...(control.helpText !== undefined ? { helpText: control.helpText } : {}),
    ...(control.required !== undefined ? { required: control.required } : {}),
    ...(control.disabled !== undefined ? { disabled: control.disabled } : {}),
    ...(control.defaultValue !== undefined
      ? { defaultValue: cloneAnswer(control.defaultValue) }
      : {}),
    ...(control.placeholder !== undefined ? { placeholder: control.placeholder } : {}),
    ...(control.options !== undefined
      ? {
          options: control.options.map((option) => ({
            value: option.id,
            label: option.label,
            ...(option.description !== undefined ? { description: option.description } : {}),
            ...(option.disabled !== undefined ? { disabled: option.disabled } : {})
          }))
        }
      : {}),
    ...(control.validation !== undefined ? { validation: { ...control.validation } } : {}),
    ...(control.visibleWhen !== undefined
      ? {
          visibleWhen: {
            fieldId: control.visibleWhen.controlId,
            operator: control.visibleWhen.operator,
            ...(control.visibleWhen.value !== undefined
              ? { value: cloneAnswer(control.visibleWhen.value) }
              : {})
          }
        }
      : {})
  };
}

export function fromSharedFormSpecCandidate(
  shared: SharedFormSpecCompatibilityDto
): FormRelaySpecCandidateResult {
  const differences = contractDifferences();
  if (shared.controls.some((control) => control.type === "ranking")) {
    return {
      compatible: false,
      blockers: [
        blocker(
          "shared_ranking_is_unsupported",
          "Shared ranking controls cannot be represented by the public Form Relay FormSpec 1.0 field vocabulary.",
          "controls"
        )
      ],
      differences,
      ...(shared.request !== undefined ? { requestContext: cloneRequest(shared.request) } : {})
    };
  }

  const candidate: FormSpec = {
    schemaVersion: "1.0",
    formId: shared.formId,
    version: shared.version,
    title: shared.title,
    ...(shared.description !== undefined ? { description: shared.description } : {}),
    ...(shared.submitLabel !== undefined ? { submitLabel: shared.submitLabel } : {}),
    ...(shared.cancelLabel !== undefined ? { cancelLabel: shared.cancelLabel } : {}),
    fields: shared.controls.map(mapSharedControlToField),
    ...(shared.sections !== undefined
      ? {
          pages: shared.sections.map((section) => ({
            id: section.id,
            title: section.title,
            ...(section.description !== undefined ? { description: section.description } : {}),
            fieldIds: [...section.controlIds]
          }))
        }
      : {}),
    ...(shared.presentation !== undefined ? { presentation: { ...shared.presentation } } : {})
  };

  const validation = validateFormSpec(candidate);
  const validationBlockers = validation.issues
    .filter((issue) => issue.severity === "error")
    .map((issue) =>
      blocker(
        `form_relay_rejects_${issue.code}`,
        `Form Relay's existing FormSpec 1.0 policy rejects the reverse candidate: ${issue.message}`,
        issue.path
      )
    );
  const semanticBlockers = findForwardBlockers(candidate).filter(
    (issue) => issue.code === "disabled_field_semantics_require_stage_b"
  );
  const blockers = [...validationBlockers, ...semanticBlockers];
  return {
    compatible: blockers.length === 0,
    ...(validation.spec !== undefined ? { candidate: validation.spec } : { candidate }),
    ...(shared.request !== undefined ? { requestContext: cloneRequest(shared.request) } : {}),
    blockers,
    differences
  };
}

export function toSharedFormResponseCandidate(
  response: FormResponse,
  context: FormResponseCompatibilityContext
): SharedFormResponseCandidateResult {
  const candidate: SharedFormResponseCompatibilityDto = {
    schemaVersion: "nobodyworld.form-response/1.0",
    submissionId: response.responseId,
    formId: response.formId,
    formVersion: response.formVersion,
    specDigest: context.sharedSpecDigest,
    status: response.status,
    answers: cloneAnswers(response.answers),
    submittedAt: response.submittedAt,
    idempotencyKey: response.idempotencyKey,
    ...(context.requestNonce !== undefined ? { requestNonce: context.requestNonce } : {}),
    provenance: {
      origin: cloneOrigin(context.origin),
      source: response.source === "elicitation" ? "native" : "widget",
      ...(context.correlationId !== undefined
        ? { correlationId: context.correlationId }
        : {}),
      ...(context.requestId !== undefined ? { requestId: context.requestId } : {})
    }
  };
  const blockers: FormContractCompatibilityIssue[] = [];
  if (response.status !== "submitted" && Object.keys(response.answers).length > 0) {
    blockers.push(
      blocker(
        "non_submitted_response_has_answers",
        "Cancelled and declined shared responses cannot carry answers; the adapter did not discard them silently.",
        "answers"
      )
    );
  }
  return {
    compatible: blockers.length === 0,
    candidate,
    blockers,
    differences: [
      difference(
        "response_id_is_conformance_submission_id",
        "responseId maps to submissionId only in the Stage A conformance representation.",
        "responseId"
      ),
      difference(
        "application_response_metadata_is_not_shared",
        "sessionId, expiresAt, displayAnswers, summary, answerDigest, deletion, retention, and replay indexes remain application-owned."
      ),
      difference(
        "shared_digest_is_explicit_context",
        "The shared specDigest is supplied explicitly and does not replace Form Relay's existing specDigest.",
        "specDigest"
      )
    ]
  };
}
