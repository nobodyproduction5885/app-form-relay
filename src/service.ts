import { createHash, randomUUID } from "node:crypto";
import {
  buildDisplayAnswers,
  stableStringify,
  summarizeResponse,
  validateAnswers,
  validateFormSpec
} from "./domain/core.ts";
import {
  FORM_SCHEMA_VERSION,
  type FormAnswers,
  type FormDeletionReceipt,
  type FormRenderPayload,
  type FormResponse,
  type FormResponseSource,
  type FormResponseStatus,
  type FormSession,
  type FormSpec
} from "./domain/types.ts";
import { FormRelayError } from "./errors.ts";
import type { Logger } from "./logger.ts";
import { FORM_OPERATION_COST, PrincipalRateLimiter, type FormOperation } from "./rate-limit.ts";
import type { FormStore } from "./storage/store.ts";

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export interface FormServiceOptions {
  sessionTtlMs: number;
  responseTtlMs: number;
  rateLimitWindowMs?: number;
  rateLimitMaxCost?: number;
  clock?: () => Date;
  idGenerator?: () => string;
}

export interface CompleteFormInput {
  sessionId: string;
  idempotencyKey: string;
  status: FormResponseStatus;
  source: FormResponseSource;
  answers?: unknown;
}

function digest(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function addMilliseconds(date: Date, milliseconds: number): string {
  return new Date(date.getTime() + milliseconds).toISOString();
}

function formatIssues(issues: { path: string; message: string }[]): string {
  return issues.map((item) => `${item.path}: ${item.message}`).join(" ");
}

export class FormService {
  private readonly store: FormStore;
  private readonly logger: Logger;
  private readonly options: FormServiceOptions;
  private readonly clock: () => Date;
  private readonly idGenerator: () => string;
  private readonly rateLimiter: PrincipalRateLimiter;

  constructor(store: FormStore, logger: Logger, options: FormServiceOptions) {
    this.store = store;
    this.logger = logger;
    this.options = options;
    this.clock = options.clock ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? randomUUID;
    this.rateLimiter = new PrincipalRateLimiter({
      windowMs: options.rateLimitWindowMs ?? 60_000,
      maxCost: options.rateLimitMaxCost ?? 1_000,
      clock: () => this.clock().getTime()
    });
  }

  private assertOperationAllowed(principalId: string, operation: FormOperation): void {
    const decision = this.rateLimiter.consume(principalId, FORM_OPERATION_COST[operation]);
    if (decision.allowed) return;
    this.logger.warn("principal_rate_limited", {
      principalId,
      operation,
      retryAfterMs: decision.retryAfterMs
    });
    throw new FormRelayError(
      "Too many Form Relay operations. Try again shortly.",
      "rate_limit_exceeded",
      [],
      429
    );
  }

  async createSession(
    principalId: string,
    form: FormSpec,
    requestId?: string
  ): Promise<FormRenderPayload> {
    this.assertOperationAllowed(principalId, "create_session");
    if (requestId && !REQUEST_ID_PATTERN.test(requestId)) {
      throw new FormRelayError(
        "requestId must be 8-128 characters using letters, numbers, periods, underscores, colons, or hyphens.",
        "invalid_request_id"
      );
    }

    const validation = validateFormSpec(form);
    if (!validation.valid || !validation.spec) {
      throw new FormRelayError(
        `Invalid form specification. ${formatIssues(validation.issues)}`,
        "invalid_form_spec",
        validation.issues
      );
    }

    const normalized = validation.spec;
    const now = this.clock();
    const session: FormSession = {
      sessionId: this.idGenerator(),
      ...(requestId ? { requestId } : {}),
      form: normalized,
      specDigest: digest(normalized),
      createdAt: now.toISOString(),
      expiresAt: addMilliseconds(now, this.options.sessionTtlMs)
    };

    const result = await this.store.createSession(principalId, session);
    if (result.kind === "conflict" || !result.session) {
      throw new FormRelayError(
        result.message ?? "Unable to create form session.",
        "session_creation_conflict",
        [],
        409
      );
    }

    this.logger.info("form_session_ready", {
      sessionId: result.session.sessionId,
      formId: result.session.form.formId,
      formVersion: result.session.form.version,
      fieldCount: result.session.form.fields.length,
      idempotentReplay: result.kind === "existing"
    });

    return {
      kind: "form_render",
      sessionId: result.session.sessionId,
      specDigest: result.session.specDigest,
      expiresAt: result.session.expiresAt,
      form: result.session.form
    };
  }

  async getSession(principalId: string, sessionId: string): Promise<FormSession> {
    const session = await this.store.getSession(principalId, sessionId);
    if (!session) {
      throw new FormRelayError(
        "Form session was not found or has expired.",
        "session_not_found",
        [],
        404
      );
    }
    return session;
  }

  async completeForm(
    principalId: string,
    input: CompleteFormInput
  ): Promise<FormResponse> {
    this.assertOperationAllowed(principalId, "complete_form");
    if (!IDEMPOTENCY_PATTERN.test(input.idempotencyKey)) {
      throw new FormRelayError(
        "idempotencyKey must be 8-128 characters using letters, numbers, periods, underscores, colons, or hyphens.",
        "invalid_idempotency_key"
      );
    }

    const session = await this.getSession(principalId, input.sessionId);
    let answers: FormAnswers = {};
    if (input.status === "submitted") {
      const validation = validateAnswers(session.form, input.answers ?? {});
      if (!validation.valid) {
        throw new FormRelayError(
          `Invalid form answers. ${formatIssues(validation.issues)}`,
          "invalid_form_answers",
          validation.issues
        );
      }
      answers = validation.answers;
    }

    const now = this.clock();
    const responseId = this.idGenerator();
    const displayAnswers = buildDisplayAnswers(session.form, answers);
    const response: FormResponse = {
      schemaVersion: FORM_SCHEMA_VERSION,
      responseId,
      sessionId: session.sessionId,
      formId: session.form.formId,
      formVersion: session.form.version,
      specDigest: session.specDigest,
      status: input.status,
      source: input.source,
      answers,
      displayAnswers,
      summary: summarizeResponse(session.form, input.status, displayAnswers),
      submittedAt: now.toISOString(),
      expiresAt: addMilliseconds(now, this.options.responseTtlMs),
      idempotencyKey: input.idempotencyKey,
      answerDigest: digest({ status: input.status, answers })
    };

    const result = await this.store.commitResponse(principalId, response);
    if (result.kind === "missing_session") {
      throw new FormRelayError(
        result.message ?? "Form session was not found.",
        "session_not_found",
        [],
        404
      );
    }
    if (result.kind === "conflict" || !result.response) {
      throw new FormRelayError(
        result.message ?? "Form session was already completed.",
        "completion_conflict",
        [],
        409
      );
    }

    this.logger.info("form_completed", {
      sessionId: result.response.sessionId,
      responseId: result.response.responseId,
      formId: result.response.formId,
      status: result.response.status,
      source: result.response.source,
      answerCount: Object.keys(result.response.answers).length,
      idempotentReplay: result.kind === "existing"
    });
    return result.response;
  }

  async getResponse(principalId: string, responseId: string): Promise<FormResponse> {
    this.assertOperationAllowed(principalId, "get_response");
    const response = await this.store.getResponse(principalId, responseId);
    if (!response) {
      throw new FormRelayError(
        "Form response was not found or has expired.",
        "response_not_found",
        [],
        404
      );
    }
    return response;
  }

  async deleteResponse(
    principalId: string,
    responseId: string
  ): Promise<FormDeletionReceipt> {
    this.assertOperationAllowed(principalId, "delete_response");
    const result = await this.store.deleteResponse(principalId, responseId);
    this.logger.info("form_response_deleted", {
      principalId,
      responseId,
      existed: result.kind === "deleted"
    });
    return { responseId, status: "deleted" };
  }
}
