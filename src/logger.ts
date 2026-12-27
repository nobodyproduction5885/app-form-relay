export type LogLevel = "debug" | "info" | "warn" | "error";

const REDACTED_EXACT_KEYS = new Set([
  "answer",
  "answers",
  "displayanswers",
  "response",
  "content",
  "defaultvalue",
  "authorization",
  "cookie",
  "setcookie",
  "password",
  "passcode",
  "token",
  "secret",
  "credential",
  "credentials",
  "apikey",
  "accesstoken",
  "refreshtoken",
  "bearertoken",
  "clientsecret",
  "proxysecret",
  "privatekey",
  "seedphrase"
]);

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizedKey(key);
  if (REDACTED_EXACT_KEYS.has(normalized)) return true;
  if (normalized.endsWith("password") || normalized.endsWith("passcode")) return true;
  if (normalized.endsWith("privatekey") || normalized.endsWith("seedphrase")) return true;
  if (normalized.endsWith("credential") || normalized.endsWith("credentials")) return true;
  if (
    normalized.endsWith("token") &&
    /(?:access|refresh|auth|authorization|bearer|session|identity|oauth|api)/.test(normalized)
  ) {
    return true;
  }
  if (
    normalized.endsWith("secret") &&
    /(?:client|proxy|auth|oauth|api|webhook|signing|shared)/.test(normalized)
  ) {
    return true;
  }
  return normalized.endsWith("apikey");
}

function sanitize(value: unknown, logAnswers: boolean): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitize(entry, logAnswers));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => {
        const normalized = normalizedKey(key);
        if (isSensitiveKey(key) && !(logAnswers && normalized === "answers")) {
          return [key, "[REDACTED]"];
        }
        return [key, sanitize(entry, logAnswers)];
      })
    );
  }
  return value;
}

export class Logger {
  private readonly service: string;
  private readonly logAnswers: boolean;

  constructor(service = "form-relay", logAnswers = false) {
    this.service = service;
    this.logAnswers = logAnswers;
  }

  log(level: LogLevel, event: string, details: Record<string, unknown> = {}): void {
    const record = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      event,
      ...(sanitize(details, this.logAnswers) as Record<string, unknown>)
    };
    const line = JSON.stringify(record);
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  }

  debug(event: string, details?: Record<string, unknown>): void {
    this.log("debug", event, details);
  }

  info(event: string, details?: Record<string, unknown>): void {
    this.log("info", event, details);
  }

  warn(event: string, details?: Record<string, unknown>): void {
    this.log("warn", event, details);
  }

  error(event: string, details?: Record<string, unknown>): void {
    this.log("error", event, details);
  }
}
