import path from "node:path";

export type StorageMode = "memory" | "file";

const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORBIDDEN_TRUSTED_IDENTITY_HEADERS = new Set([
  "authorization",
  "cookie",
  "host",
  "origin",
  "referer",
  "mcp-session-id",
  "mcp-protocol-version"
]);

export interface AppConfig {
  environment: "development" | "test" | "production";
  host: string;
  port: number;
  storageMode: StorageMode;
  dataDirectory: string;
  sessionTtlMs: number;
  responseTtlMs: number;
  pruneIntervalMs: number;
  principalRateLimitWindowMs: number;
  principalRateLimitMaxCost: number;
  corsOrigins: string[];
  allowedHosts?: string[];
  maxMcpSessions: number;
  mcpSessionIdleTtlMs: number;
  bearerToken?: string;
  trustedPrincipalHeader?: string;
  trustedProxySecret?: string;
  trustedProxySecretHeader: string;
  allowAnonymous: boolean;
  publicBaseUrl?: string;
  widgetDomain?: string;
  widgetHtmlPath?: string;
  challengeToken?: string;
  challengePath: string;
  logAnswers: boolean;
}

function integerFromEnv(name: string, fallback: number, minimum: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new Error(`${name} must be an integer greater than or equal to ${minimum}.`);
  }
  return parsed;
}

function optional(value: string | undefined): string | undefined {
  const cleaned = value?.trim();
  return cleaned ? cleaned : undefined;
}

function environmentFromEnv(): AppConfig["environment"] {
  const value = process.env.FORM_RELAY_ENV ?? process.env.NODE_ENV ?? "development";
  if (value === "development" || value === "test" || value === "production") {
    return value;
  }
  throw new Error("FORM_RELAY_ENV must be development, test, or production.");
}

function validateHeaderName(name: string, variable: string): void {
  if (!HEADER_NAME_PATTERN.test(name)) {
    throw new Error(`${variable} must be a valid HTTP header name.`);
  }
}

function validateOrigin(origin: string, environment: AppConfig["environment"]): void {
  const parsed = new URL(origin);
  if (parsed.origin !== origin) {
    throw new Error(`CORS origin must be an exact origin without a path: ${origin}`);
  }
  if (environment === "production" && parsed.protocol !== "https:") {
    throw new Error(`Production CORS origins must use HTTPS: ${origin}`);
  }
}


function normalizeAllowedHost(value: string): string {
  const cleaned = value.trim().toLowerCase();
  if (!cleaned || cleaned === "*" || /[/?#@]/.test(cleaned) || cleaned.includes("://")) {
    throw new Error(`Invalid FORM_RELAY_ALLOWED_HOSTS entry: ${value}`);
  }
  try {
    const parsed = new URL(`http://${cleaned}`);
    if (parsed.hostname !== cleaned) {
      throw new Error();
    }
    return parsed.hostname;
  } catch {
    throw new Error(
      `FORM_RELAY_ALLOWED_HOSTS entries must be hostnames without schemes, ports, or paths: ${value}`
    );
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function storageFromEnv(): StorageMode {
  const value = process.env.FORM_RELAY_STORAGE ?? "file";
  if (value === "memory" || value === "file") return value;
  throw new Error("FORM_RELAY_STORAGE must be memory or file.");
}

export function loadConfig(): AppConfig {
  const environment = environmentFromEnv();
  const host = process.env.FORM_RELAY_HOST?.trim() || "127.0.0.1";
  const port = integerFromEnv("FORM_RELAY_PORT", 7180, 1);
  if (port > 65_535) throw new Error("FORM_RELAY_PORT must be 65535 or lower.");

  const corsOrigins = (process.env.FORM_RELAY_CORS_ORIGINS ?? "*")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const configuredPublicBaseUrl = optional(process.env.FORM_RELAY_PUBLIC_BASE_URL);
  let publicBaseUrl: string | undefined;
  let publicHostname: string | undefined;
  if (configuredPublicBaseUrl) {
    const parsed = new URL(configuredPublicBaseUrl);
    if (parsed.origin !== configuredPublicBaseUrl) {
      throw new Error(
        "FORM_RELAY_PUBLIC_BASE_URL must be an exact origin without a path, query, fragment, or trailing slash."
      );
    }
    if (environment === "production" && parsed.protocol !== "https:") {
      throw new Error("FORM_RELAY_PUBLIC_BASE_URL must use HTTPS in production.");
    }
    publicBaseUrl = parsed.origin;
    publicHostname = parsed.hostname.toLowerCase();
  }

  const configuredAllowedHosts = (process.env.FORM_RELAY_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(normalizeAllowedHost);
  const allowedHosts = unique([
    ...configuredAllowedHosts,
    ...(publicHostname ? [publicHostname] : []),
    "localhost",
    "127.0.0.1",
    "[::1]"
  ]);
  const shouldUseExplicitHostAllowlist =
    configuredAllowedHosts.length > 0 || Boolean(publicHostname);
  if (
    environment === "production" &&
    ["0.0.0.0", "::"].includes(host) &&
    !shouldUseExplicitHostAllowlist
  ) {
    throw new Error(
      "Production wildcard binds require FORM_RELAY_ALLOWED_HOSTS or FORM_RELAY_PUBLIC_BASE_URL for Host-header validation."
    );
  }

  if (environment === "production" && corsOrigins.includes("*")) {
    throw new Error("Production requires explicit FORM_RELAY_CORS_ORIGINS; wildcard is rejected.");
  }
  for (const origin of corsOrigins) {
    if (origin !== "*") validateOrigin(origin, environment);
  }

  const allowAnonymous =
    process.env.FORM_RELAY_ALLOW_ANONYMOUS === "true" || environment !== "production";
  const bearerToken = optional(process.env.FORM_RELAY_BEARER_TOKEN);
  const trustedPrincipalHeader = optional(
    process.env.FORM_RELAY_TRUSTED_PRINCIPAL_HEADER
  )?.toLowerCase();
  const trustedProxySecret = optional(process.env.FORM_RELAY_TRUSTED_PROXY_SECRET);
  const trustedProxySecretHeader =
    optional(process.env.FORM_RELAY_TRUSTED_PROXY_SECRET_HEADER)?.toLowerCase() ??
    "x-form-relay-proxy-secret";
  validateHeaderName(trustedProxySecretHeader, "FORM_RELAY_TRUSTED_PROXY_SECRET_HEADER");
  if (trustedPrincipalHeader) {
    validateHeaderName(trustedPrincipalHeader, "FORM_RELAY_TRUSTED_PRINCIPAL_HEADER");
    if (FORBIDDEN_TRUSTED_IDENTITY_HEADERS.has(trustedPrincipalHeader)) {
      throw new Error(
        `FORM_RELAY_TRUSTED_PRINCIPAL_HEADER cannot use reserved header ${trustedPrincipalHeader}.`
      );
    }
    if (trustedPrincipalHeader === trustedProxySecretHeader) {
      throw new Error(
        "FORM_RELAY_TRUSTED_PRINCIPAL_HEADER and FORM_RELAY_TRUSTED_PROXY_SECRET_HEADER must differ."
      );
    }
  }
  if (bearerToken && trustedPrincipalHeader) {
    throw new Error(
      "Configure either FORM_RELAY_BEARER_TOKEN or FORM_RELAY_TRUSTED_PRINCIPAL_HEADER, not both."
    );
  }
  if (trustedPrincipalHeader && !trustedProxySecret) {
    throw new Error(
      "FORM_RELAY_TRUSTED_PRINCIPAL_HEADER requires FORM_RELAY_TRUSTED_PROXY_SECRET so clients cannot spoof the identity header."
    );
  }
  if (environment === "production" && bearerToken && bearerToken.length < 32) {
    throw new Error("FORM_RELAY_BEARER_TOKEN must contain at least 32 characters in production.");
  }
  if (environment === "production" && trustedProxySecret && trustedProxySecret.length < 32) {
    throw new Error(
      "FORM_RELAY_TRUSTED_PROXY_SECRET must contain at least 32 characters in production."
    );
  }
  if (environment === "production" && !allowAnonymous && !bearerToken && !trustedPrincipalHeader) {
    throw new Error(
      "Production requires FORM_RELAY_BEARER_TOKEN or FORM_RELAY_TRUSTED_PRINCIPAL_HEADER unless FORM_RELAY_ALLOW_ANONYMOUS=true is explicitly accepted."
    );
  }

  const widgetDomain = optional(process.env.FORM_RELAY_WIDGET_DOMAIN);
  if (widgetDomain) {
    const parsed = new URL(widgetDomain);
    if (parsed.origin !== widgetDomain) {
      throw new Error("FORM_RELAY_WIDGET_DOMAIN must be an exact origin without a path.");
    }
    if (environment === "production" && parsed.protocol !== "https:") {
      throw new Error("FORM_RELAY_WIDGET_DOMAIN must use HTTPS in production.");
    }
  }

  const challengePath =
    optional(process.env.OPENAI_APPS_CHALLENGE_PATH) ??
    "/.well-known/openai-apps-challenge";
  if (!challengePath.startsWith("/") || challengePath.includes("..")) {
    throw new Error("OPENAI_APPS_CHALLENGE_PATH must be an absolute safe URL path.");
  }

  const sessionTtlMs = integerFromEnv(
    "FORM_RELAY_SESSION_TTL_MS",
    30 * 60 * 1_000,
    60_000
  );
  const responseTtlMs = integerFromEnv(
    "FORM_RELAY_RESPONSE_TTL_MS",
    7 * 24 * 60 * 60 * 1_000,
    60_000
  );
  const pruneIntervalMs = integerFromEnv(
    "FORM_RELAY_PRUNE_INTERVAL_MS",
    5 * 60 * 1_000,
    1_000
  );
  if (pruneIntervalMs > Math.min(sessionTtlMs, responseTtlMs)) {
    throw new Error(
      "FORM_RELAY_PRUNE_INTERVAL_MS cannot exceed the shorter configured retention TTL."
    );
  }
  const principalRateLimitWindowMs = integerFromEnv(
    "FORM_RELAY_PRINCIPAL_RATE_LIMIT_WINDOW_MS",
    60_000,
    1_000
  );
  const principalRateLimitMaxCost = integerFromEnv(
    "FORM_RELAY_PRINCIPAL_RATE_LIMIT_MAX_COST",
    environment === "production" ? 120 : 1_000,
    5
  );

  return {
    environment,
    host,
    port,
    storageMode: storageFromEnv(),
    dataDirectory: path.resolve(process.env.FORM_RELAY_DATA_DIR?.trim() || ".data"),
    sessionTtlMs,
    responseTtlMs,
    pruneIntervalMs,
    principalRateLimitWindowMs,
    principalRateLimitMaxCost,
    corsOrigins,
    ...(shouldUseExplicitHostAllowlist ? { allowedHosts } : {}),
    maxMcpSessions: integerFromEnv("FORM_RELAY_MAX_MCP_SESSIONS", 256, 1),
    mcpSessionIdleTtlMs: integerFromEnv(
      "FORM_RELAY_MCP_SESSION_IDLE_TTL_MS",
      30 * 60 * 1_000,
      60_000
    ),
    ...(bearerToken ? { bearerToken } : {}),
    ...(trustedPrincipalHeader ? { trustedPrincipalHeader } : {}),
    ...(trustedProxySecret ? { trustedProxySecret } : {}),
    trustedProxySecretHeader,
    allowAnonymous,
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
    ...(widgetDomain ? { widgetDomain } : {}),
    ...(optional(process.env.FORM_RELAY_WIDGET_HTML)
      ? { widgetHtmlPath: path.resolve(process.env.FORM_RELAY_WIDGET_HTML as string) }
      : {}),
    ...(optional(process.env.OPENAI_APPS_CHALLENGE_TOKEN)
      ? { challengeToken: optional(process.env.OPENAI_APPS_CHALLENGE_TOKEN) }
      : {}),
    challengePath,
    logAnswers: process.env.FORM_RELAY_LOG_ANSWERS === "true"
  };
}
