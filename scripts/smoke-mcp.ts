import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FormSpec } from "../src/domain/types.ts";

interface FormEnvelope {
  form: FormSpec;
}

interface FormRelayHydration {
  sessionId?: string;
}

interface CompletionContent {
  kind?: string;
  response?: {
    responseId?: string;
    status?: string;
  };
}

function appVisibility(tool: { _meta?: Record<string, unknown> }): unknown {
  const ui = tool._meta?.ui;
  return ui && typeof ui === "object" && "visibility" in ui
    ? (ui as { visibility?: unknown }).visibility
    : undefined;
}

function sessionIdFrom(result: { _meta?: Record<string, unknown> }): string {
  const hydration = result._meta?.formRelay as FormRelayHydration | undefined;
  assert.match(hydration?.sessionId ?? "", /^[0-9a-f-]{36}$/i);
  return hydration!.sessionId!;
}

function responseIdFrom(structuredContent: unknown, expectedStatus: string): string {
  const completion = structuredContent as CompletionContent | undefined;
  assert.equal(completion?.kind, "form_completion");
  assert.equal(completion?.response?.status, expectedStatus);
  assert.match(completion?.response?.responseId ?? "", /^[0-9a-f-]{36}$/i);
  return completion!.response!.responseId!;
}

async function main(): Promise<void> {
  const endpoint = new URL(process.env.FORM_RELAY_SMOKE_URL ?? "http://127.0.0.1:7180/mcp");
  const token = process.env.FORM_RELAY_SMOKE_BEARER_TOKEN?.trim();
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: token
      ? { headers: { Authorization: `Bearer ${token}` } }
      : undefined
  });
  const client = new Client({ name: "form-relay-smoke", version: "0.1.1" });

  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, "form-relay");
    assert.match(client.getInstructions() ?? "", /get_form_response/);

    const listed = await client.listTools();
    const names = new Set(listed.tools.map((tool) => tool.name));
    for (const required of [
      "render_form",
      "submit_form_response",
      "cancel_form_session",
      "get_form_response",
      "delete_form_response",
      "collect_form_native"
    ]) {
      assert.ok(names.has(required), `Missing tool: ${required}`);
    }

    const submitTool = listed.tools.find((tool) => tool.name === "submit_form_response");
    const cancelTool = listed.tools.find((tool) => tool.name === "cancel_form_session");
    assert.deepEqual(appVisibility(submitTool ?? {}), ["app"]);
    assert.deepEqual(appVisibility(cancelTool ?? {}), ["app"]);

    const deleteTool = listed.tools.find((tool) => tool.name === "delete_form_response");
    assert.equal(deleteTool?.annotations?.destructiveHint, true);
    assert.equal(deleteTool?.annotations?.idempotentHint, true);
    const deleteInput = deleteTool?.inputSchema as {
      properties?: { confirmation?: { const?: unknown } };
    } | undefined;
    assert.equal(deleteInput?.properties?.confirmation?.const, "delete");

    const envelope = JSON.parse(
      await readFile(path.resolve("examples/native-decision.json"), "utf8")
    ) as FormEnvelope;
    const rendered = await client.callTool({
      name: "render_form",
      arguments: { form: envelope.form, requestId: `smoke-${randomUUID()}` }
    });
    assert.equal(rendered.isError, undefined, "render_form returned an error.");
    assert.equal(
      (rendered.structuredContent as { kind?: string } | undefined)?.kind,
      "form_render",
      "render_form did not return form_render structured content."
    );
    const modelVisible = rendered.structuredContent as Record<string, unknown>;
    assert.equal("sessionId" in modelVisible, false, "render_form leaked its session ID.");
    assert.equal("form" in modelVisible, false, "render_form leaked full widget hydration.");
    assert.ok(rendered._meta, "render_form did not provide hidden widget metadata.");
    const submittedSessionId = sessionIdFrom(rendered);

    const submitted = await client.callTool({
      name: "submit_form_response",
      arguments: {
        sessionId: submittedSessionId,
        idempotencyKey: `smoke-submit-${randomUUID()}`,
        answers: {
          target: "mvp",
          capabilities: ["widget", "native"],
          public_release: false,
          maximum_monthly_cost: 0
        }
      }
    });
    assert.notEqual(submitted.isError, true, "submit_form_response returned an error.");
    const submittedResponseId = responseIdFrom(submitted.structuredContent, "submitted");

    const retrieved = await client.callTool({
      name: "get_form_response",
      arguments: { responseId: submittedResponseId }
    });
    assert.notEqual(retrieved.isError, true, "get_form_response returned an error.");
    const response = retrieved.structuredContent as {
      kind?: string;
      response?: { status?: string; answers?: Record<string, unknown> };
    } | undefined;
    assert.equal(response?.kind, "form_response");
    assert.equal(response?.response?.status, "submitted");
    assert.equal(response?.response?.answers?.target, "mvp");

    const deletion = await client.callTool({
      name: "delete_form_response",
      arguments: { responseId: submittedResponseId, confirmation: "delete" }
    });
    assert.equal(deletion.isError, undefined, "delete_form_response returned an error.");
    assert.equal(
      (deletion.structuredContent as { kind?: string } | undefined)?.kind,
      "form_deletion",
      "delete_form_response did not return the idempotent deletion receipt."
    );

    const cancelledRender = await client.callTool({
      name: "render_form",
      arguments: { form: envelope.form, requestId: `smoke-cancel-${randomUUID()}` }
    });
    assert.notEqual(cancelledRender.isError, true, "second render_form returned an error.");
    const cancelledSessionId = sessionIdFrom(cancelledRender);
    const cancelled = await client.callTool({
      name: "cancel_form_session",
      arguments: {
        sessionId: cancelledSessionId,
        idempotencyKey: `smoke-cancel-${randomUUID()}`
      }
    });
    assert.notEqual(cancelled.isError, true, "cancel_form_session returned an error.");
    const cancelledResponseId = responseIdFrom(cancelled.structuredContent, "cancelled");
    const cancelledRetrieved = await client.callTool({
      name: "get_form_response",
      arguments: { responseId: cancelledResponseId }
    });
    assert.notEqual(cancelledRetrieved.isError, true, "cancelled response retrieval failed.");
    assert.equal(
      (cancelledRetrieved.structuredContent as { response?: { status?: string } } | undefined)
        ?.response?.status,
      "cancelled"
    );

    const resource = await client.readResource({ uri: "ui://form-relay/form-v1.1.0.html" });
    const html = resource.contents.find((content) => "text" in content)?.text;
    assert.ok(html?.includes("Form Relay"), "Widget resource did not contain the expected app HTML.");

    console.log(`MCP smoke test passed against ${endpoint.href}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
