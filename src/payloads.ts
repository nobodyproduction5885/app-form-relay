import type {
  FormCompletionPayload,
  FormDeletionPayload,
  FormDeletionReceipt,
  FormRenderPayload,
  FormRenderResult,
  FormResponse,
  FormResponsePayload,
  PublicFormResponse
} from "./domain/types.ts";

export function toFormRenderResult(payload: FormRenderPayload): FormRenderResult {
  return {
    kind: "form_render",
    formId: payload.form.formId,
    formVersion: payload.form.version,
    title: payload.form.title,
    fieldCount: payload.form.fields.length
  };
}

export function toFormCompletionPayload(response: FormResponse): FormCompletionPayload {
  return {
    kind: "form_completion",
    response: {
      responseId: response.responseId,
      formId: response.formId,
      formVersion: response.formVersion,
      status: response.status,
      summary: response.summary
    }
  };
}

export function toPublicFormResponse(response: FormResponse): PublicFormResponse {
  return {
    schemaVersion: response.schemaVersion,
    responseId: response.responseId,
    formId: response.formId,
    formVersion: response.formVersion,
    status: response.status,
    source: response.source,
    answers: Object.fromEntries(
      Object.entries(response.answers).map(([key, value]) => [
        key,
        Array.isArray(value) ? [...value] : value
      ])
    ),
    displayAnswers: response.displayAnswers.map((answer) => ({
      ...answer,
      value: Array.isArray(answer.value) ? [...answer.value] : answer.value,
      displayValue: Array.isArray(answer.displayValue)
        ? [...answer.displayValue]
        : answer.displayValue
    })),
    summary: response.summary
  };
}

export function toFormResponsePayload(response: FormResponse): FormResponsePayload {
  return {
    kind: "form_response",
    response: toPublicFormResponse(response)
  };
}

export function toFormDeletionPayload(receipt: FormDeletionReceipt): FormDeletionPayload {
  return {
    kind: "form_deletion",
    response: { ...receipt }
  };
}
