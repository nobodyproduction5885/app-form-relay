import type { App, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import {
  buildDisplayAnswers,
  computeVisibility,
  validateAnswers
} from "../src/domain/core.ts";
import type {
  DisplayAnswer,
  FormAnswer,
  FormAnswers,
  FormCompletionPayload,
  FormField,
  FormPage,
  FormRenderPayload
} from "../src/domain/types.ts";
import {
  FormCompletionPayloadSchema,
  FormRenderPayloadSchema
} from "../src/schemas.ts";
import "./styles.css";

interface FormRelayDraftState {
  sessionId: string;
  answers: FormAnswers;
}

interface OpenAICompatibilityHost {
  toolOutput?: unknown;
  toolResponseMetadata?: unknown;
  widgetState?: unknown;
  setWidgetState?(state: unknown): void;
}

declare global {
  interface Window {
    openai?: OpenAICompatibilityHost;
  }
}

function resultText(result: CallToolResult): string {
  const part = result.content?.find((entry) => entry.type === "text");
  return part?.type === "text" ? part.text : "The tool did not return a readable message.";
}

function parseRenderPayload(value: unknown): FormRenderPayload | undefined {
  const parsed = FormRenderPayloadSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function findFormRelayMetadata(value: unknown, depth = 0): unknown {
  if (depth > 6 || !isRecord(value)) return undefined;
  if ("formRelay" in value) return value.formRelay;
  for (const key of ["_meta", "mcp_tool_result", "call_tool_result", "result", "data"]) {
    const found = findFormRelayMetadata(value[key], depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function parseRenderResult(result: CallToolResult): FormRenderPayload | undefined {
  return (
    parseRenderPayload(findFormRelayMetadata(result._meta)) ??
    parseRenderPayload(result.structuredContent)
  );
}

function parseCompletionPayload(value: unknown): FormCompletionPayload | undefined {
  const parsed = FormCompletionPayloadSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function defaultAnswers(payload: FormRenderPayload): FormAnswers {
  const answers: FormAnswers = {};
  for (const field of payload.form.fields) {
    if (field.defaultValue !== undefined) {
      answers[field.id] = Array.isArray(field.defaultValue)
        ? [...field.defaultValue]
        : field.defaultValue;
    }
  }
  return answers;
}

function knownDraftAnswers(payload: FormRenderPayload, value: unknown): FormAnswers | undefined {
  if (!isRecord(value)) return undefined;
  const known = new Set(payload.form.fields.map((field) => field.id));
  const restored: FormAnswers = defaultAnswers(payload);
  for (const [fieldId, answer] of Object.entries(value)) {
    if (known.has(fieldId)) restored[fieldId] = answer as FormAnswer;
  }
  return restored;
}

function widgetDraft(): FormRelayDraftState | undefined {
  const state = window.openai?.widgetState;
  if (!isRecord(state)) return undefined;
  const privateContent = isRecord(state.privateContent) ? state.privateContent : undefined;
  const candidate = privateContent?.formRelayDraft ?? state.formRelayDraft;
  if (!isRecord(candidate) || typeof candidate.sessionId !== "string") return undefined;
  if (!isRecord(candidate.answers)) return undefined;
  return {
    sessionId: candidate.sessionId,
    answers: candidate.answers as FormAnswers
  };
}

function loadDraft(payload: FormRenderPayload): FormAnswers {
  const defaults = defaultAnswers(payload);
  if (!payload.form.presentation?.persistDraft) return defaults;

  const hostDraft = widgetDraft();
  if (hostDraft?.sessionId === payload.sessionId) {
    return knownDraftAnswers(payload, hostDraft.answers) ?? defaults;
  }

  return defaults;
}

function saveDraft(sessionId: string, answers: FormAnswers): void {
  const openai = window.openai;
  if (openai?.setWidgetState) {
    const current = isRecord(openai.widgetState) ? openai.widgetState : {};
    const privateContent = isRecord(current.privateContent) ? current.privateContent : {};
    openai.setWidgetState({
      ...current,
      privateContent: {
        ...privateContent,
        formRelayDraft: { sessionId, answers }
      }
    });
  }
}

function clearDraft(): void {
  const openai = window.openai;
  if (openai?.setWidgetState && isRecord(openai.widgetState)) {
    const current = { ...openai.widgetState };
    if (isRecord(current.privateContent)) {
      const privateContent = { ...current.privateContent };
      delete privateContent.formRelayDraft;
      current.privateContent = privateContent;
    }
    delete current.formRelayDraft;
    openai.setWidgetState(current);
  }
}

function newIdempotencyKey(prefix: string, sessionId: string): string {
  const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  return `${prefix}:${sessionId}:${uuid}`;
}

function FieldHelp({ field }: { field: FormField }) {
  if (!field.helpText) return null;
  return (
    <p className="field-help" id={`${field.id}-help`}>
      {field.helpText}
    </p>
  );
}

function FieldError({ fieldId, message }: { fieldId: string; message?: string }) {
  if (!message) return null;
  return (
    <p className="field-error" id={`${fieldId}-error`} role="alert">
      {message}
    </p>
  );
}

interface FieldControlProps {
  field: FormField;
  value: FormAnswer | undefined;
  error?: string;
  onChange(value: FormAnswer | undefined): void;
}

function FieldControl({ field, value, error, onChange }: FieldControlProps) {
  const describedBy = [
    field.helpText ? `${field.id}-help` : undefined,
    error ? `${field.id}-error` : undefined
  ]
    .filter(Boolean)
    .join(" ");
  const common = {
    id: field.id,
    name: field.id,
    disabled: field.disabled,
    "aria-invalid": Boolean(error),
    "aria-describedby": describedBy || undefined
  } as const;

  if (field.type === "boolean") {
    return (
      <fieldset
        className="choice-group"
        id={field.id}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy || undefined}
        tabIndex={error ? -1 : undefined}
      >
        <legend className="field-label">
          {field.label}
          {field.required ? <span className="required">Required</span> : null}
        </legend>
        <FieldHelp field={field} />
        <div className="choice-grid two-column">
          {[
            { label: "True", answer: true },
            { label: "False", answer: false }
          ].map((option) => (
            <label className="choice-card" key={option.label}>
              <input
                type="radio"
                name={field.id}
                checked={value === option.answer}
                disabled={field.disabled}
                onChange={() => onChange(option.answer)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
        <FieldError fieldId={field.id} message={error} />
      </fieldset>
    );
  }

  if (field.type === "single_choice") {
    return (
      <fieldset
        className="choice-group"
        id={field.id}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy || undefined}
        tabIndex={error ? -1 : undefined}
      >
        <legend className="field-label">
          {field.label}
          {field.required ? <span className="required">Required</span> : null}
        </legend>
        <FieldHelp field={field} />
        <div className="choice-grid">
          {(field.options ?? []).map((option) => (
            <label className="choice-card" key={option.value}>
              <input
                type="radio"
                name={field.id}
                value={option.value}
                checked={value === option.value}
                disabled={field.disabled || option.disabled}
                onChange={() => onChange(option.value)}
              />
              <span className="choice-copy">
                <strong>{option.label}</strong>
                {option.description ? <small>{option.description}</small> : null}
              </span>
            </label>
          ))}
        </div>
        <FieldError fieldId={field.id} message={error} />
      </fieldset>
    );
  }

  if (field.type === "multi_choice") {
    const selections = Array.isArray(value) ? value : [];
    return (
      <fieldset
        className="choice-group"
        id={field.id}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy || undefined}
        tabIndex={error ? -1 : undefined}
      >
        <legend className="field-label">
          {field.label}
          {field.required ? <span className="required">Required</span> : null}
        </legend>
        <FieldHelp field={field} />
        <div className="choice-grid">
          {(field.options ?? []).map((option) => {
            const checked = selections.includes(option.value);
            return (
              <label className="choice-card" key={option.value}>
                <input
                  type="checkbox"
                  name={field.id}
                  value={option.value}
                  checked={checked}
                  disabled={field.disabled || option.disabled}
                  onChange={() => {
                    const next = checked
                      ? selections.filter((entry) => entry !== option.value)
                      : [...selections, option.value];
                    onChange(next);
                  }}
                />
                <span className="choice-copy">
                  <strong>{option.label}</strong>
                  {option.description ? <small>{option.description}</small> : null}
                </span>
              </label>
            );
          })}
        </div>
        <FieldError fieldId={field.id} message={error} />
      </fieldset>
    );
  }

  const label = (
    <label className="field-label" htmlFor={field.id}>
      {field.label}
      {field.required ? <span className="required">Required</span> : null}
    </label>
  );

  if (field.type === "long_text") {
    return (
      <div className="field-block">
        {label}
        <FieldHelp field={field} />
        <textarea
          {...common}
          rows={5}
          placeholder={field.placeholder}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
        <FieldError fieldId={field.id} message={error} />
      </div>
    );
  }

  if (field.type === "number") {
    return (
      <div className="field-block">
        {label}
        <FieldHelp field={field} />
        <input
          {...common}
          type="number"
          placeholder={field.placeholder}
          min={field.validation?.minimum}
          max={field.validation?.maximum}
          step={field.validation?.step ?? (field.validation?.integer ? 1 : "any")}
          value={typeof value === "number" ? value : ""}
          onChange={(event) => {
            const raw = event.target.value;
            onChange(raw === "" ? undefined : Number(raw));
          }}
        />
        <FieldError fieldId={field.id} message={error} />
      </div>
    );
  }

  const inputType = field.type === "email" ? "email" : field.type === "date" ? "date" : "text";
  return (
    <div className="field-block">
      {label}
      <FieldHelp field={field} />
      <input
        {...common}
        type={inputType}
        placeholder={field.placeholder}
        minLength={field.validation?.minLength}
        maxLength={field.validation?.maxLength}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError fieldId={field.id} message={error} />
    </div>
  );
}

function Review({ answers }: { answers: DisplayAnswer[] }) {
  return (
    <section className="review" aria-labelledby="review-title">
      <h2 id="review-title">Review your answers</h2>
      <p>Confirm the selections below before submitting them to the conversation.</p>
      <dl>
        {answers.map((answer) => (
          <div className="review-row" key={answer.fieldId}>
            <dt>{answer.label}</dt>
            <dd>
              {Array.isArray(answer.displayValue)
                ? answer.displayValue.join(", ") || "Not answered"
                : answer.displayValue}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface FormViewProps {
  app: App;
  payload: FormRenderPayload;
  hostContext?: McpUiHostContext;
}

function FormView({ app, payload, hostContext }: FormViewProps) {
  const [answers, setAnswers] = useState<FormAnswers>(() => loadDraft(payload));
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [completion, setCompletion] = useState<FormCompletionPayload>();
  const [followUpSent, setFollowUpSent] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const submitKey = useRef(newIdempotencyKey("submit", payload.sessionId));
  const cancelKey = useRef(newIdempotencyKey("cancel", payload.sessionId));

  useEffect(() => {
    if (payload.form.presentation?.persistDraft) {
      saveDraft(payload.sessionId, answers);
    }
  }, [answers, payload.form.presentation?.persistDraft, payload.sessionId]);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const pages = useMemo<FormPage[]>(() => {
    if (payload.form.presentation?.mode === "stepper" && payload.form.pages?.length) {
      return payload.form.pages;
    }
    return [
      {
        id: "all",
        title: payload.form.title,
        description: payload.form.description,
        fieldIds: payload.form.fields.map((field) => field.id)
      }
    ];
  }, [payload]);

  const reviewEnabled = Boolean(payload.form.presentation?.reviewBeforeSubmit);
  const totalSteps = pages.length + (reviewEnabled ? 1 : 0);
  const isReview = reviewEnabled && step === pages.length;
  const currentPage = pages[Math.min(step, pages.length - 1)] as FormPage;
  const fieldById = useMemo(
    () => new Map(payload.form.fields.map((field) => [field.id, field])),
    [payload]
  );
  const visibility = useMemo(
    () => computeVisibility(payload.form, answers),
    [payload, answers]
  );
  const currentFields = currentPage.fieldIds
    .map((id) => fieldById.get(id))
    .filter((field): field is FormField => Boolean(field && visibility.get(field.id)));

  const updateAnswer = useCallback((fieldId: string, value: FormAnswer | undefined) => {
    setAnswers((current) => {
      const next = { ...current };
      if (value === undefined || value === null || value === "") delete next[fieldId];
      else next[fieldId] = Array.isArray(value) ? [...value] : value;
      return next;
    });
    setErrors((current) => {
      const next = { ...current };
      delete next[fieldId];
      return next;
    });
  }, []);

  const collectErrors = useCallback(
    (fieldIds?: Set<string>): boolean => {
      const validation = validateAnswers(payload.form, answers);
      const next: Record<string, string> = {};
      for (const item of validation.issues) {
        if (item.severity !== "error" || !item.path.startsWith("answers.")) continue;
        const fieldId = item.path.slice("answers.".length);
        if (fieldIds && !fieldIds.has(fieldId)) continue;
        next[fieldId] ??= item.message;
      }
      setErrors(next);
      if (Object.keys(next).length) {
        requestAnimationFrame(() => {
          const first = document.querySelector<HTMLElement>("[aria-invalid='true']");
          first?.focus();
        });
      }
      return Object.keys(next).length === 0;
    },
    [answers, payload]
  );

  const nextStep = useCallback(() => {
    const ids = new Set(currentFields.map((field) => field.id));
    if (!collectErrors(ids)) return;
    setStep((current) => Math.min(current + 1, totalSteps - 1));
  }, [collectErrors, currentFields, totalSteps]);

  const notifyConversation = useCallback(
    async (completed: FormCompletionPayload): Promise<boolean> => {
      const response = completed.response;
      const contextText =
        `Form Relay completed “${payload.form.title}” with status ${response.status}. ` +
        `Canonical response ID: ${response.responseId}. Call get_form_response with this ID before continuing.`;

      try {
        await app.updateModelContext({
          content: [{ type: "text", text: contextText }],
          structuredContent: {
            formRelay: {
              responseId: response.responseId,
              formId: response.formId,
              formVersion: response.formVersion,
              status: response.status
            }
          }
        });
      } catch {
        // Context updates are optional. A follow-up message can still resume the chat.
      }

      let sent = false;
      try {
        const result = await app.sendMessage({
          role: "user",
          content: [
            {
              type: "text",
              text:
                `I ${response.status === "submitted" ? "submitted" : response.status} the form. ` +
                `Continue using Form Relay response ${response.responseId}.`
            }
          ]
        });
        sent = !result.isError;
      } catch {
        sent = false;
      }
      setFollowUpSent(sent);
      return sent;
    },
    [app, payload.form.title]
  );

  const submit = useCallback(async () => {
    if (!collectErrors()) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await app.callServerTool({
        name: "submit_form_response",
        arguments: {
          sessionId: payload.sessionId,
          idempotencyKey: submitKey.current,
          answers
        }
      });
      if (result.isError) throw new Error(resultText(result));
      const completed = parseCompletionPayload(result.structuredContent);
      if (!completed) throw new Error("The server returned an invalid completion payload.");
      setCompletion(completed);
      clearDraft();
      await notifyConversation(completed);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [answers, app, collectErrors, notifyConversation, payload.sessionId]);

  const cancel = useCallback(async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await app.callServerTool({
        name: "cancel_form_session",
        arguments: {
          sessionId: payload.sessionId,
          idempotencyKey: cancelKey.current
        }
      });
      if (result.isError) throw new Error(resultText(result));
      const completed = parseCompletionPayload(result.structuredContent);
      if (!completed) throw new Error("The server returned an invalid cancellation payload.");
      setCompletion(completed);
      clearDraft();
      await notifyConversation(completed);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [app, notifyConversation, payload.sessionId]);

  const retryFollowUp = useCallback(async () => {
    if (!completion) return;
    await notifyConversation(completion);
  }, [completion, notifyConversation]);

  const toggleFullscreen = useCallback(async () => {
    try {
      await app.requestDisplayMode({
        mode: hostContext?.displayMode === "fullscreen" ? "inline" : "fullscreen"
      });
    } catch {
      setFailure("Fullscreen is not available in this host.");
    }
  }, [app, hostContext?.displayMode]);

  if (completion) {
    return (
      <main className="shell completed" style={safeAreaStyle(hostContext)}>
        <div className="status-icon" aria-hidden="true">
          {completion.response.status === "submitted" ? "✓" : "—"}
        </div>
        <p className="eyebrow">Form Relay</p>
        <h1>{completion.response.status === "submitted" ? "Answers submitted" : "Form closed"}</h1>
        <p>{completion.response.summary}</p>
        <div className="response-id">
          <span>Canonical response</span>
          <code>{completion.response.responseId}</code>
        </div>
        {followUpSent ? (
          <p className="quiet">The conversation has been notified and can retrieve the canonical response.</p>
        ) : (
          <button className="primary" type="button" onClick={() => void retryFollowUp()}>
            Continue in chat
          </button>
        )}
      </main>
    );
  }

  const progress = Math.round(((step + 1) / totalSteps) * 100);
  const reviewAnswers = buildDisplayAnswers(payload.form, answers);
  const canFullscreen = hostContext?.availableDisplayModes?.includes("fullscreen");

  return (
    <main
      className={`shell density-${payload.form.presentation?.density ?? "comfortable"}`}
      style={safeAreaStyle(hostContext)}
    >
      <header className="form-header">
        <div>
          <p className="eyebrow">Form Relay</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {payload.form.title}
          </h1>
          {payload.form.description ? <p>{payload.form.description}</p> : null}
        </div>
        {canFullscreen ? (
          <button
            className="icon-button"
            type="button"
            aria-label={hostContext?.displayMode === "fullscreen" ? "Exit fullscreen" : "Open fullscreen"}
            onClick={() => void toggleFullscreen()}
          >
            {hostContext?.displayMode === "fullscreen" ? "↙" : "↗"}
          </button>
        ) : null}
      </header>

      {payload.form.presentation?.showProgress && totalSteps > 1 ? (
        <div className="progress-block" aria-label={`Step ${step + 1} of ${totalSteps}`}>
          <div className="progress-copy">
            <span>Step {step + 1} of {totalSteps}</span>
            <span>{progress}%</span>
          </div>
          <progress max={100} value={progress} />
        </div>
      ) : null}

      <section className="form-body">
        {isReview ? (
          <Review answers={reviewAnswers} />
        ) : (
          <>
            {pages.length > 1 ? (
              <div className="page-heading">
                <h2>{currentPage.title}</h2>
                {currentPage.description ? <p>{currentPage.description}</p> : null}
              </div>
            ) : null}
            {currentFields.length ? (
              currentFields.map((field) => (
                <FieldControl
                  key={field.id}
                  field={field}
                  value={answers[field.id]}
                  error={errors[field.id]}
                  onChange={(value) => updateAnswer(field.id, value)}
                />
              ))
            ) : (
              <p className="quiet">No questions are visible on this step based on the current answers.</p>
            )}
          </>
        )}
      </section>

      {failure ? <div className="failure" role="alert">{failure}</div> : null}

      <footer className="actions">
        <button className="secondary danger-text" type="button" disabled={busy} onClick={() => void cancel()}>
          {payload.form.cancelLabel ?? "Cancel"}
        </button>
        <div className="action-group">
          {step > 0 ? (
            <button className="secondary" type="button" disabled={busy} onClick={() => setStep((current) => current - 1)}>
              Back
            </button>
          ) : null}
          {step < totalSteps - 1 ? (
            <button className="primary" type="button" disabled={busy} onClick={nextStep}>
              Continue
            </button>
          ) : (
            <button className="primary" type="button" disabled={busy} onClick={() => void submit()}>
              {busy ? "Submitting…" : payload.form.submitLabel ?? "Submit"}
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}

function safeAreaStyle(hostContext?: McpUiHostContext): CSSProperties {
  return {
    paddingTop: hostContext?.safeAreaInsets?.top,
    paddingRight: hostContext?.safeAreaInsets?.right,
    paddingBottom: hostContext?.safeAreaInsets?.bottom,
    paddingLeft: hostContext?.safeAreaInsets?.left
  };
}

function FormRelayApp() {
  const [payload, setPayload] = useState<FormRenderPayload>();
  const [hostContext, setHostContext] = useState<McpUiHostContext>();
  const [protocolError, setProtocolError] = useState<string>();

  const { app, error } = useApp({
    appInfo: { name: "Form Relay", version: "0.1.1" },
    capabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    onAppCreated(createdApp) {
      createdApp.ontoolresult = async (result) => {
        const next = parseRenderResult(result);
        if (next) {
          setPayload(next);
          setProtocolError(undefined);
        } else if (result.isError) {
          setProtocolError(resultText(result));
        }
      };
      createdApp.onhostcontextchanged = (next) => {
        setHostContext((current) => ({ ...current, ...next }));
      };
      createdApp.onerror = (appError) => {
        setProtocolError(appError.message);
      };
      createdApp.onteardown = async () => ({});
    }
  });

  useEffect(() => {
    if (!app) return;
    setHostContext(app.getHostContext());
  }, [app]);

  useEffect(() => {
    const metadataPayload = parseRenderPayload(
      findFormRelayMetadata(window.openai?.toolResponseMetadata)
    );
    const compatibilityPayload =
      metadataPayload ?? parseRenderPayload(window.openai?.toolOutput);
    if (compatibilityPayload) setPayload(compatibilityPayload);
  }, []);

  useEffect(() => {
    if (hostContext?.theme) document.documentElement.dataset.theme = hostContext.theme;
  }, [hostContext?.theme]);

  if (error) return <ConnectionState title="Unable to connect" detail={error.message} />;
  if (protocolError) return <ConnectionState title="Form unavailable" detail={protocolError} />;
  if (!app) return <ConnectionState title="Connecting" detail="Opening the secure MCP App bridge…" />;
  if (!payload) return <ConnectionState title="Preparing form" detail="Waiting for the form specification…" />;
  return (
    <FormView
      key={payload.sessionId}
      app={app}
      payload={payload}
      hostContext={hostContext}
    />
  );
}

function ConnectionState({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="shell connection-state">
      <div className="spinner" aria-hidden="true" />
      <p className="eyebrow">Form Relay</p>
      <h1>{title}</h1>
      <p>{detail}</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FormRelayApp />
  </StrictMode>
);
