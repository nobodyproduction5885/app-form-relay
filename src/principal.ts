import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { AppConfig } from "./config.ts";
import { FormRelayError } from "./errors.ts";

function hashPrincipal(namespace: string, value: string): string {
  const hash = createHash("sha256").update(`${namespace}\0${value}`).digest("hex");
  return `${namespace}:${hash}`;
}

function bearerFromRequest(request: Request): string | undefined {
  const authorization = request.header("authorization");
  if (!authorization?.startsWith("Bearer ")) return undefined;
  const token = authorization.slice("Bearer ".length).trim();
  return token || undefined;
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  if (leftBytes.length !== rightBytes.length) return false;
  return timingSafeEqual(leftBytes, rightBytes);
}

function authenticateStaticBearer(request: Request, expected: string): string {
  const actual = bearerFromRequest(request);
  if (!actual || !constantTimeEqual(actual, expected)) {
    throw new FormRelayError("Authentication required.", "unauthorized", [], 401);
  }
  return hashPrincipal("static-bearer", expected);
}

function principalFromTrustedHeader(request: Request, headerName: string): string {
  const value = request.header(headerName)?.trim();
  if (!value || value.length > 512) {
    throw new FormRelayError(
      `Trusted identity header ${headerName} is missing or invalid.`,
      "unauthorized",
      [],
      401
    );
  }
  return hashPrincipal(`header-${headerName}`, value);
}

function authenticateTrustedProxy(request: Request, config: AppConfig): void {
  if (!config.trustedProxySecret) {
    throw new FormRelayError(
      "Trusted proxy authentication is not configured.",
      "unauthorized",
      [],
      401
    );
  }
  const actual = request.header(config.trustedProxySecretHeader)?.trim();
  if (!actual || !constantTimeEqual(actual, config.trustedProxySecret)) {
    throw new FormRelayError("Trusted proxy authentication failed.", "unauthorized", [], 401);
  }
}

export function resolvePrincipal(request: Request, config: AppConfig): string {
  let staticPrincipal: string | undefined;
  if (config.bearerToken) {
    staticPrincipal = authenticateStaticBearer(request, config.bearerToken);
  }
  if (config.trustedPrincipalHeader) {
    authenticateTrustedProxy(request, config);
    return principalFromTrustedHeader(request, config.trustedPrincipalHeader);
  }
  if (staticPrincipal) return staticPrincipal;
  if (config.allowAnonymous) return `anonymous:${randomUUID()}`;
  throw new FormRelayError("Authenticated identity is required.", "unauthorized", [], 401);
}

export function verifyPrincipal(
  request: Request,
  config: AppConfig,
  expectedPrincipal: string
): void {
  if (expectedPrincipal.startsWith("anonymous:")) {
    if (!config.allowAnonymous) {
      throw new FormRelayError("Anonymous sessions are disabled.", "unauthorized", [], 401);
    }
    return;
  }
  const actual = resolvePrincipal(request, config);
  if (!constantTimeEqual(actual, expectedPrincipal)) {
    throw new FormRelayError("MCP session identity changed.", "forbidden", [], 403);
  }
}
