import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import cors from "cors";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { AppRuntime } from "./runtime.ts";
import { FormRelayError } from "./errors.ts";
import { resolvePrincipal, verifyPrincipal } from "./principal.ts";
import { createServer } from "./server.ts";
import { APP_NAME, APP_VERSION } from "./version.ts";

interface SessionEntry {
  principalId: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  lastSeenAt: number;
  activeRequests: number;
}

function sessionIdFromRequest(request: Request): string | undefined {
  const value = request.header("mcp-session-id")?.trim();
  return value || undefined;
}

function sendProtocolError(
  response: Response,
  status: number,
  code: number,
  message: string
): void {
  if (response.headersSent) return;
  response.status(status).json({
    jsonrpc: "2.0",
    error: { code, message },
    id: null
  });
}

function numericStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { status?: unknown; statusCode?: unknown };
  for (const value of [candidate.statusCode, candidate.status]) {
    if (typeof value === "number" && Number.isInteger(value) && value >= 400 && value <= 599) {
      return value;
    }
  }
  return undefined;
}

function protocolCode(status: number): number {
  if (status === 400) return -32600;
  if (status === 401) return -32001;
  if (status === 403) return -32003;
  if (status === 413) return -32013;
  if (status === 429 || status === 503) return -32029;
  return -32603;
}

function handleHttpError(
  error: unknown,
  response: Response,
  runtime: AppRuntime,
  event: string
): void {
  const status = error instanceof FormRelayError ? error.statusCode : numericStatus(error) ?? 500;
  runtime.logger.error(event, {
    status,
    code: error instanceof FormRelayError ? error.code : "internal_error",
    errorType: error instanceof Error ? error.name : typeof error,
    ...(error instanceof FormRelayError && error.issues.length
      ? {
          issues: error.issues.map(({ code, path, severity }) => ({
            code,
            path,
            severity
          }))
        }
      : {})
  });
  if (status === 401 && !response.headersSent) {
    response.setHeader("WWW-Authenticate", 'Bearer realm="form-relay"');
  }

  const publicMessage =
    error instanceof FormRelayError
      ? error.message
      : status === 413
        ? "Request body is too large."
        : status >= 500
          ? "Internal server error."
          : "Request rejected.";
  sendProtocolError(response, status, protocolCode(status), publicMessage);
}

async function withSessionRequest(
  entry: SessionEntry,
  action: () => Promise<void>
): Promise<void> {
  entry.activeRequests += 1;
  entry.lastSeenAt = Date.now();
  try {
    await action();
  } finally {
    entry.activeRequests = Math.max(0, entry.activeRequests - 1);
    entry.lastSeenAt = Date.now();
  }
}

export async function startHttpServer(runtime: AppRuntime): Promise<{
  close(): Promise<void>;
}> {
  const { config, logger } = runtime;
  const app = createMcpExpressApp({
    host: config.host,
    ...(config.allowedHosts ? { allowedHosts: config.allowedHosts } : {})
  });
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustedPrincipalHeader ? 1 : false);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new FormRelayError(
            "Origin is not allowed by FORM_RELAY_CORS_ORIGINS.",
            "origin_not_allowed",
            [],
            403
          )
        );
      },
      methods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "Accept",
        "Mcp-Session-Id",
        "Mcp-Protocol-Version",
        "Last-Event-ID"
      ],
      exposedHeaders: ["Mcp-Session-Id"]
    })
  );

  app.get("/healthz", (_request, response) => {
    response.status(200).json({ status: "ok", service: APP_NAME, version: APP_VERSION });
  });
  app.get("/readyz", async (_request, response) => {
    const health = await runtime.store.health();
    response.status(health.healthy ? 200 : 503).json({
      healthy: health.healthy,
      detail:
        config.environment === "production"
          ? health.healthy
            ? "storage ready"
            : "storage unavailable"
          : health.detail
    });
  });
  if (config.challengeToken) {
    app.get(config.challengePath, (_request, response) => {
      response.type("text/plain").send(config.challengeToken);
    });
  }

  const sessions = new Map<string, SessionEntry>();
  let pendingInitializations = 0;

  const disposeSession = async (sessionId: string, reason: string): Promise<void> => {
    const entry = sessions.get(sessionId);
    if (!entry) return;
    sessions.delete(sessionId);
    await entry.transport.close().catch(() => undefined);
    await entry.server.close().catch(() => undefined);
    logger.info("mcp_session_closed", {
      sessionId,
      principalId: entry.principalId,
      reason
    });
  };

  const idleSweep = setInterval(() => {
    const threshold = Date.now() - config.mcpSessionIdleTtlMs;
    for (const [sessionId, entry] of sessions) {
      if (entry.activeRequests === 0 && entry.lastSeenAt <= threshold) {
        void disposeSession(sessionId, "idle_timeout");
      }
    }
  }, Math.min(Math.max(Math.floor(config.mcpSessionIdleTtlMs / 2), 1_000), 60_000));
  idleSweep.unref();

  const loadSession = (request: Request): SessionEntry | undefined => {
    const sessionId = sessionIdFromRequest(request);
    return sessionId ? sessions.get(sessionId) : undefined;
  };

  const requireSession = (request: Request, response: Response): SessionEntry | undefined => {
    const entry = loadSession(request);
    if (!entry) {
      sendProtocolError(response, 400, -32000, "Missing or invalid MCP session ID.");
      return undefined;
    }
    verifyPrincipal(request, config, entry.principalId);
    return entry;
  };

  app.post("/mcp", async (request: Request, response: Response) => {
    let initializing = false;
    let transientServer: McpServer | undefined;
    let transientTransport: StreamableHTTPServerTransport | undefined;
    try {
      const presentedSessionId = sessionIdFromRequest(request);
      const existing = loadSession(request);
      if (existing) {
        verifyPrincipal(request, config, existing.principalId);
        await withSessionRequest(existing, () =>
          existing.transport.handleRequest(request, response, request.body)
        );
        return;
      }

      if (presentedSessionId) {
        sendProtocolError(response, 400, -32000, "Invalid or expired MCP session ID.");
        return;
      }

      if (!isInitializeRequest(request.body)) {
        sendProtocolError(
          response,
          400,
          -32000,
          "Initialize request required when no MCP session exists."
        );
        return;
      }

      if (sessions.size + pendingInitializations >= config.maxMcpSessions) {
        sendProtocolError(response, 503, -32029, "MCP session capacity is temporarily full.");
        return;
      }
      pendingInitializations += 1;
      initializing = true;

      const principalId = resolvePrincipal(request, config);
      let server!: McpServer;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized(sessionId) {
          sessions.set(sessionId, {
            principalId,
            server,
            transport,
            lastSeenAt: Date.now(),
            activeRequests: 0
          });
          logger.info("mcp_session_initialized", {
            sessionId,
            principalId,
            activeSessions: sessions.size
          });
        }
      });
      transport.onclose = () => {
        const sessionId = transport.sessionId;
        if (sessionId && sessions.delete(sessionId)) {
          void server.close().catch(() => undefined);
          logger.info("mcp_session_closed", {
            sessionId,
            principalId,
            reason: "transport_closed"
          });
        }
      };
      server = createServer(runtime, principalId);
      transientServer = server;
      transientTransport = transport;
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
      const initializedSessionId = transport.sessionId;
      if (initializedSessionId) {
        const entry = sessions.get(initializedSessionId);
        if (entry) entry.lastSeenAt = Date.now();
      }
    } catch (error) {
      const transientSessionId = transientTransport?.sessionId;
      if (transientSessionId) {
        await disposeSession(transientSessionId, "initialization_failed");
      } else if (transientTransport) {
        await transientTransport.close().catch(() => undefined);
        await transientServer?.close().catch(() => undefined);
      }
      handleHttpError(error, response, runtime, "mcp_post_failed");
    } finally {
      if (initializing) pendingInitializations -= 1;
    }
  });

  app.get("/mcp", async (request: Request, response: Response) => {
    try {
      const entry = requireSession(request, response);
      if (!entry) return;
      await withSessionRequest(entry, () => entry.transport.handleRequest(request, response));
    } catch (error) {
      handleHttpError(error, response, runtime, "mcp_get_failed");
    }
  });

  app.delete("/mcp", async (request: Request, response: Response) => {
    try {
      const entry = requireSession(request, response);
      if (!entry) return;
      await withSessionRequest(entry, () => entry.transport.handleRequest(request, response));
    } catch (error) {
      handleHttpError(error, response, runtime, "mcp_delete_failed");
    }
  });

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    handleHttpError(error, response, runtime, "http_middleware_failed");
  });

  const httpServer = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const server = app.listen(config.port, config.host, () => resolve(server));
    server.once("error", reject);
  });

  logger.info("http_server_started", {
    host: config.host,
    port: config.port,
    mcpUrl: `${config.publicBaseUrl ?? `http://${config.host}:${config.port}`}/mcp`,
    anonymous: config.allowAnonymous,
    maxMcpSessions: config.maxMcpSessions,
    mcpSessionIdleTtlMs: config.mcpSessionIdleTtlMs
  });

  return {
    async close(): Promise<void> {
      clearInterval(idleSweep);
      await Promise.all(
        [...sessions.keys()].map((sessionId) => disposeSession(sessionId, "server_shutdown"))
      );
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
      logger.info("http_server_closed");
    }
  };
}
