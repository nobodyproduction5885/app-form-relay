import type { FormIssue } from "./domain/types.ts";

export class FormRelayError extends Error {
  readonly code: string;
  readonly issues: FormIssue[];
  readonly statusCode: number;

  constructor(
    message: string,
    code: string,
    issues: FormIssue[] = [],
    statusCode = 400
  ) {
    super(message);
    this.name = "FormRelayError";
    this.code = code;
    this.issues = issues;
    this.statusCode = statusCode;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
