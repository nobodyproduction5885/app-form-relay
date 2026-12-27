import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ElicitResultSchema,
  type CallToolResult,
  type PrimitiveSchemaDefinition,
  type ReadResourceResult
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  checkNativeCompatibility,
  toNativeRequestedSchema
} from "./domain/core.ts";
import type { FormRenderPayload, FormResponse } from "./domain/types.ts";
import { FormRelayError } from "./errors.ts";
import {
  toFormCompletionPayload,
  toFormDeletionPayload,
  toFormRenderResult,
  toFormResponsePayload
} from "./payloads.ts";
import type { AppRuntime } from "./runtime.ts";
import {
  FormAnswersSchema,
  FormCompletionPayloadSchema,
  FormDeletionPayloadSchema,
  FormRenderResultSchema,
  FormResponsePayloadSchema,
  FormSpecSchema
} from "./schemas.ts";
import { APP_NAME, APP_VERSION } from "./version.ts";
import { FORM_RESOURCE_URI } from "./widget-document.ts";

const SERVER_INSTRUCTIONS =
  "Use render_form when a user must make two or more bounded decisions or when checkboxes, true/false, or multiple choice are clearer than prose. Never request passwords, tokens, payment data, government identifiers, protected health information, or other restricted data. After a widget submission, call get_form_response with the canonical response ID before continuing. Use delete_form_response only after the user explicitly asks to delete a canonical response. Use collect_form_native only when host-native form elicitation is preferable or the MCP App UI is unavailable.";

function asStructuredContent(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function publicToolError(error: unknown): CallToolResult {
  const code = error instanceof FormRelayError ? error.code : "internal_error";
  const message =
    error instanceof FormRelayError ? error.message : "The request could not be completed.";
  return {
    isError: true,
    content: [{ type: "text", text: `${code}: ${message}` }]
  };
}

function recordToolFailure(
  runtime: AppRuntime,
  event: string,
  principalId: string,
  error: unknown,
  details: Record<string, unknown> = {}
): void {
  const record: Record<string, unknown> = {
    principalId,
    code: error instanceof FormRelayError ? error.code : "internal_error",
    errorType: error instanceof Error ? error.name : typeof error,
    ...details
  };
  if (error instanceof FormRelayError && error.issues.length) {
    record.issues = error.issues.map(({ code, path, severity }) => ({
      code,
      path,
      severity
    }));
  }
  if (error instanceof FormRelayError) runtime.logger.warn(event, record);
  else runtime.logger.error(event, record);
}

function renderSummary(payload: FormRenderPayload): string {
  return [
    `Interactive form ready: ${payload.form.title}.`,
    `Form ID: ${payload.form.formId}; version: ${payload.form.version}.`,
    "Wait for the user to submit or cancel the component. After submission, call get_form_response using the canonical response ID supplied by the component."
  ].join(" ");
}

function widgetCompletionResult(response: FormResponse): CallToolResult {
  const payload = toFormCompletionPayload(response);
  return {
    structuredContent: asStructuredContent(payload),
    content: [{ type: "text", text: response.summary }]
  };
}

function modelResponseResult(response: FormResponse): CallToolResult {
  const payload = toFormResponsePayload(response);
  return {
    structuredContent: asStructuredContent(payload),
    content: [{ type: "text", text: response.summary }]
  };
}

function deletionResult(responseId: string): CallToolResult {
  const payload = toFormDeletionPayload({ responseId, status: "deleted" });
  return {
    structuredContent: asStructuredContent(payload),
    content: [
      {
        type: "text",
        text: "The requested Form Relay response is deleted or was already absent."
      }
    ]
  };
}

export function createServer(runtime: AppRuntime, principalId: string): McpServer {
  const server = new McpServer(
    { name: APP_NAME, version: APP_VERSION },
    { instructions: SERVER_INSTRUCTIONS }
  );

  registerAppTool(
    server,
    "render_form",
    {
      title: "Render structured form",
      description:
        "Use this when the user should answer bounded questions through checkboxes, radio choices, true/false controls, text fields, numbers, dates, a stepper, or a review screen. Do not use it for authentication, secrets, payment data, government identifiers, protected health information, or unrelated open-ended writing.",
      inputSchema: {
        form: FormSpecSchema,
        requestId: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{8,128}$/)
          .optional()
          .describe("Optional retry-safe creation key for this exact form request.")
      },
      outputSchema: FormRenderResultSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false
      },
      _meta: {
        ui: { resourceUri: FORM_RESOURCE_URI },
        "openai/outputTemplate": FORM_RESOURCE_URI,
        "openai/toolInvocation/invoking": "Preparing form…",
        "openai/toolInvocation/invoked": "Form ready"
      }
    },
    async ({ form, requestId }): Promise<CallToolResult> => {
      try {
        const hydration = await runtime.forms.createSession(principalId, form, requestId);
        return {
          structuredContent: asStructuredContent(toFormRenderResult(hydration)),
          content: [{ type: "text", text: renderSummary(hydration) }],
          _meta: {
            formRelay: hydration
          }
        };
      } catch (error) {
        recordToolFailure(runtime, "render_form_failed", principalId, error);
        return publicToolError(error);
      }
    }
  );

  server.registerTool(
    "submit_form_response",
    {
      title: "Submit form response",
      description:
        "Use this only from the Form Relay component to validate the user's answers and create one canonical response record.",
      inputSchema: {
        sessionId: z.string().uuid(),
        idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/),
        answers: FormAnswersSchema
      },
      outputSchema: FormCompletionPayloadSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true
      },
      _meta: {
        ui: { visibility: ["app"] }
      }
    },
    async ({ sessionId, idempotencyKey, answers }): Promise<CallToolResult> => {
      try {
        const response = await runtime.forms.completeForm(principalId, {
          sessionId,
          idempotencyKey,
          status: "submitted",
          source: "widget",
          answers
        });
        return widgetCompletionResult(response);
      } catch (error) {
        recordToolFailure(runtime, "submit_form_failed", principalId, error, { sessionId });
        return publicToolError(error);
      }
    }
  );

  server.registerTool(
    "cancel_form_session",
    {
      title: "Cancel form session",
      description:
        "Use this only from the Form Relay component to record the user's explicit cancellation.",
      inputSchema: {
        sessionId: z.string().uuid(),
        idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/)
      },
      outputSchema: FormCompletionPayloadSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true
      },
      _meta: {
        ui: { visibility: ["app"] }
      }
    },
    async ({ sessionId, idempotencyKey }): Promise<CallToolResult> => {
      try {
        const response = await runtime.forms.completeForm(principalId, {
          sessionId,
          idempotencyKey,
          status: "cancelled",
          source: "widget"
        });
        return widgetCompletionResult(response);
      } catch (error) {
        recordToolFailure(runtime, "cancel_form_failed", principalId, error, { sessionId });
        return publicToolError(error);
      }
    }
  );

  server.registerTool(
    "get_form_response",
    {
      title: "Get canonical form response",
      description:
        "Use this after Form Relay reports a canonical response ID. Retrieve the authoritative structured answers so the conversation can continue from the user's selections.",
      inputSchema: {
        responseId: z.string().uuid()
      },
      outputSchema: FormResponsePayloadSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true
      }
    },
    async ({ responseId }): Promise<CallToolResult> => {
      try {
        const response = await runtime.forms.getResponse(principalId, responseId);
        return modelResponseResult(response);
      } catch (error) {
        recordToolFailure(runtime, "get_form_response_failed", principalId, error, {
          responseId
        });
        return publicToolError(error);
      }
    }
  );

  server.registerTool(
    "delete_form_response",
    {
      title: "Delete canonical form response",
      description:
        "Use this only after the user explicitly asks to delete a canonical Form Relay response. The operation is principal-scoped, idempotent, and removes the response plus its replay and session references.",
      inputSchema: {
        responseId: z.string().uuid(),
        confirmation: z
          .literal("delete")
          .describe("Required explicit deletion confirmation literal.")
      },
      outputSchema: FormDeletionPayloadSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: true
      },
      _meta: {
        "openai/toolInvocation/invoking": "Deleting response…",
        "openai/toolInvocation/invoked": "Response deleted"
      }
    },
    async ({ responseId }): Promise<CallToolResult> => {
      try {
        await runtime.forms.deleteResponse(principalId, responseId);
        return deletionResult(responseId);
      } catch (error) {
        recordToolFailure(runtime, "delete_form_response_failed", principalId, error, {
          responseId
        });
        return publicToolError(error);
      }
    }
  );

  server.registerTool(
    "collect_form_native",
    {
      title: "Collect answers with native form",
      description:
        "Use this when a host-native MCP elicitation form is preferable or the rich Form Relay component is unavailable. Conditional and disabled fields are not supported in native mode. Do not use it for restricted or sensitive data.",
      inputSchema: {
        form: FormSpecSchema,
        requestId: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{8,128}$/)
          .optional()
      },
      outputSchema: FormResponsePayloadSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false
      }
    },
    async ({ form, requestId }, extra): Promise<CallToolResult> => {
      try {
        const compatibility = checkNativeCompatibility(form);
        if (!compatibility.compatible) {
          throw new FormRelayError(
            compatibility.issues.map((item) => item.message).join(" "),
            "native_form_incompatible",
            compatibility.issues
          );
        }

        const hydration = await runtime.forms.createSession(principalId, form, requestId);
        const requestedSchema = toNativeRequestedSchema(hydration.form);
        const result = await extra.sendRequest(
          {
            method: "elicitation/create",
            params: {
              mode: "form",
              message: hydration.form.description
                ? `${hydration.form.title}\n\n${hydration.form.description}`
                : hydration.form.title,
              requestedSchema: requestedSchema as unknown as {
                type: "object";
                properties: Record<string, PrimitiveSchemaDefinition>;
                required?: string[];
              }
            }
          },
          ElicitResultSchema
        );

        const idempotencyKey = `native:${hydration.sessionId}`;
        if (result.action === "accept") {
          const response = await runtime.forms.completeForm(principalId, {
            sessionId: hydration.sessionId,
            idempotencyKey,
            status: "submitted",
            source: "elicitation",
            answers: result.content ?? {}
          });
          return modelResponseResult(response);
        }
        const response = await runtime.forms.completeForm(principalId, {
          sessionId: hydration.sessionId,
          idempotencyKey,
          status: result.action === "decline" ? "declined" : "cancelled",
          source: "elicitation"
        });
        return modelResponseResult(response);
      } catch (error) {
        recordToolFailure(runtime, "native_form_failed", principalId, error);
        return publicToolError(error);
      }
    }
  );

  const widgetResourceMeta = {
    ui: {
      prefersBorder: true,
      ...(runtime.config.widgetDomain ? { domain: runtime.config.widgetDomain } : {}),
      csp: {
        connectDomains: [] as string[],
        resourceDomains: [] as string[]
      }
    },
    "openai/widgetDescription":
      "An interactive form that collects bounded user decisions and returns a canonical response to the conversation."
  };

  registerAppResource(
    server,
    "form-relay-widget",
    FORM_RESOURCE_URI,
    {
      mimeType: RESOURCE_MIME_TYPE,
      description: "Accessible structured-input form for Form Relay",
      _meta: widgetResourceMeta
    },
    async (): Promise<ReadResourceResult> => {
      const html = await runtime.widget.read();
      return {
        contents: [
          {
            uri: FORM_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: widgetResourceMeta
          }
        ]
      };
    }
  );

  return server;
}
