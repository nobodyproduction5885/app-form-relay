export const FORM_SCHEMA_VERSION = "1.0" as const;

export type FormSchemaVersion = typeof FORM_SCHEMA_VERSION;

export type FormFieldType =
  | "short_text"
  | "long_text"
  | "email"
  | "boolean"
  | "single_choice"
  | "multi_choice"
  | "number"
  | "date";

export type FormAnswer = string | number | boolean | string[] | null;
export type FormAnswers = Record<string, FormAnswer>;

export interface ChoiceOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export type ConditionOperator =
  | "equals"
  | "not_equals"
  | "includes"
  | "not_includes"
  | "is_set"
  | "is_not_set";

export interface VisibilityCondition {
  fieldId: string;
  operator: ConditionOperator;
  value?: FormAnswer;
}

export interface FieldValidation {
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  step?: number;
  integer?: boolean;
  minSelections?: number;
  maxSelections?: number;
}

export interface FormField {
  id: string;
  type: FormFieldType;
  label: string;
  helpText?: string;
  required?: boolean;
  disabled?: boolean;
  defaultValue?: FormAnswer;
  placeholder?: string;
  options?: ChoiceOption[];
  validation?: FieldValidation;
  visibleWhen?: VisibilityCondition;
}

export interface FormPage {
  id: string;
  title: string;
  description?: string;
  fieldIds: string[];
}

export interface FormPresentation {
  mode?: "single_page" | "stepper";
  density?: "comfortable" | "compact";
  showProgress?: boolean;
  reviewBeforeSubmit?: boolean;
  persistDraft?: boolean;
}

export interface FormSpec {
  schemaVersion: FormSchemaVersion;
  formId: string;
  version: number;
  title: string;
  description?: string;
  submitLabel?: string;
  cancelLabel?: string;
  fields: FormField[];
  pages?: FormPage[];
  presentation?: FormPresentation;
}

export type IssueSeverity = "error" | "warning";

export interface FormIssue {
  code: string;
  message: string;
  path: string;
  severity: IssueSeverity;
}

export interface FormSpecValidation {
  valid: boolean;
  issues: FormIssue[];
  spec?: FormSpec;
}

export interface AnswerValidation {
  valid: boolean;
  issues: FormIssue[];
  answers: FormAnswers;
  visibleFieldIds: string[];
}

export interface DisplayAnswer {
  fieldId: string;
  label: string;
  value: FormAnswer;
  displayValue: string | string[];
}

export type FormResponseStatus = "submitted" | "cancelled" | "declined";
export type FormResponseSource = "widget" | "elicitation";

export interface FormSession {
  sessionId: string;
  requestId?: string;
  form: FormSpec;
  specDigest: string;
  createdAt: string;
  expiresAt: string;
  responseId?: string;
}

export interface FormResponse {
  schemaVersion: FormSchemaVersion;
  responseId: string;
  sessionId: string;
  formId: string;
  formVersion: number;
  specDigest: string;
  status: FormResponseStatus;
  source: FormResponseSource;
  answers: FormAnswers;
  displayAnswers: DisplayAnswer[];
  summary: string;
  submittedAt: string;
  expiresAt: string;
  idempotencyKey: string;
  answerDigest: string;
}

/** Full widget hydration payload. This is returned only in hidden tool metadata. */
export interface FormRenderPayload {
  kind: "form_render";
  sessionId: string;
  specDigest: string;
  expiresAt: string;
  form: FormSpec;
}

/** Concise model-visible acknowledgement from render_form. */
export interface FormRenderResult {
  kind: "form_render";
  formId: string;
  formVersion: number;
  title: string;
  fieldCount: number;
}

/** Minimal receipt returned to the widget after a mutation. */
export interface FormCompletionReceipt {
  responseId: string;
  formId: string;
  formVersion: number;
  status: FormResponseStatus;
  summary: string;
}

export interface FormCompletionPayload {
  kind: "form_completion";
  response: FormCompletionReceipt;
}

/** Model-facing canonical response. Internal storage and transport metadata is omitted. */
export interface PublicFormResponse {
  schemaVersion: FormSchemaVersion;
  responseId: string;
  formId: string;
  formVersion: number;
  status: FormResponseStatus;
  source: FormResponseSource;
  answers: FormAnswers;
  displayAnswers: DisplayAnswer[];
  summary: string;
}

export interface FormResponsePayload {
  kind: "form_response";
  response: PublicFormResponse;
}

export interface FormDeletionReceipt {
  responseId: string;
  status: "deleted";
}

export interface FormDeletionPayload {
  kind: "form_deletion";
  response: FormDeletionReceipt;
}

export interface CreateSessionResult {
  kind: "created" | "existing" | "conflict";
  session?: FormSession;
  message?: string;
}

export interface CommitResponseResult {
  kind: "created" | "existing" | "conflict" | "missing_session";
  response?: FormResponse;
  message?: string;
}

export interface DeleteResponseResult {
  kind: "deleted" | "missing";
  responseId: string;
}

export interface NativeCompatibility {
  compatible: boolean;
  issues: FormIssue[];
}

export interface NativeStringChoice {
  const: string;
  title: string;
}

export type NativePrimitiveSchema =
  | {
      type: "string";
      title: string;
      description?: string;
      format?: "email" | "date" | "date-time" | "uri";
      minLength?: number;
      maxLength?: number;
      default?: string;
      oneOf?: NativeStringChoice[];
    }
  | {
      type: "number" | "integer";
      title: string;
      description?: string;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | {
      type: "boolean";
      title: string;
      description?: string;
      default?: boolean;
    }
  | {
      type: "array";
      title: string;
      description?: string;
      minItems?: number;
      maxItems?: number;
      uniqueItems: true;
      default?: string[];
      items: {
        anyOf: NativeStringChoice[];
      };
    };

export interface NativeRequestedSchema {
  type: "object";
  properties: Record<string, NativePrimitiveSchema>;
  required?: string[];
}
